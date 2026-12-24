/* The candlelit manor tavern: renderer, room, table, lights, particles, camera and the shared
   toolkit (geometry baking, textures, tweens) the other modules build with. Classic script. */
(() => {
  'use strict';
  const TABLE_Y = 0.78, TABLE_R = 1.15;
  // Head turn (radians): the pointer gives a little parallax; dragging or the keys turn much further.
  const DEG = Math.PI / 180, LOOK = Object.freeze({ passYaw: 18 * DEG, passPitch: 8 * DEG, yaw: 75 * DEG, pitch: 22 * DEG });
  const within = (v, limit) => Math.max(-limit, Math.min(limit, v));
  const easeOut = k => 1 - (1 - k) ** 3;
  const easeInOut = k => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
  const lerp = (a, b, k) => a + (b - a) * k;

  function toolkit(THREE) {
    const col = hex => new THREE.Color(hex).convertSRGBToLinear();
    const materials = {
      matte: new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
      wood: new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
      metal: new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 95, specular: 0xffe4a8, emissive: 0x1c1104,
        flatShading: true }),
      glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
      lacquer: new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 110, specular: 0xffd599 }),
      glass: new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 140, specular: 0xffffff, transparent: true,
        opacity: 0.44, depthWrite: false, emissive: 0x1c1410 }),
    };

    // Merges many coloured primitives into one mesh per material: one draw call each.
    function baker() {
      const buckets = new Map();
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
      return {
        add(geometry, color, { p = [0, 0, 0], r = [0, 0, 0], s = 1, q: quat } = {}, bucket = 'matte') {
          const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
          geometry.dispose();
          m.compose(new THREE.Vector3(...p), quat || q.setFromEuler(e.set(...r)),
            new THREE.Vector3(...(Array.isArray(s) ? s : [s, s, s])));
          g.applyMatrix4(m);
          if (!buckets.has(bucket)) buckets.set(bucket, []);
          buckets.get(bucket).push([g, col(color)]);
          return this;
        },
        build({ cast = false, receive = false, material, shade } = {}) {
          const group = new THREE.Group();
          for (const [bucket, parts] of buckets) {
            const total = parts.reduce((n, [g]) => n + g.attributes.position.count, 0);
            const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), rgb = new Float32Array(total * 3);
            let at = 0;
            for (const [g, c] of parts) {
              pos.set(g.attributes.position.array, at * 3);
              nor.set(g.attributes.normal.array, at * 3);
              const p = g.attributes.position;
              for (let i = 0; i < p.count; i++) {
                const k = shade && bucket !== 'glow' ? shade(p.getX(i), p.getY(i), p.getZ(i)) : 1;
                const tint = typeof k === 'number';                        // a number, or [r, g, b]
                rgb[(at + i) * 3] = c.r * (tint ? k : k[0]);
                rgb[(at + i) * 3 + 1] = c.g * (tint ? k : k[1]);
                rgb[(at + i) * 3 + 2] = c.b * (tint ? k : k[2]);
              }
              at += g.attributes.position.count;
              g.dispose();
            }
            const merged = new THREE.BufferGeometry();
            merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
            merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
            merged.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
            const mesh = new THREE.Mesh(merged, material || materials[bucket]);
            mesh.castShadow = cast && bucket !== 'glow';
            mesh.receiveShadow = receive && bucket !== 'glow';
            group.add(mesh);
          }
          buckets.clear();
          return group;
        },
      };
    }

    const shapes = {
      box: (w, h, d, ws = 1, hs = 1, ds = 1) => new THREE.BoxGeometry(w, h, d, ws, hs, ds),
      cyl: (top, bottom, h, seg = 12, open = false) => new THREE.CylinderGeometry(top, bottom, h, seg, 1, open),
      cone: (r, h, seg = 4) => new THREE.ConeGeometry(r, h, seg),
      ball: (r, w = 10, h = 8) => new THREE.SphereGeometry(r, w, h),
      torus: (r, tube, seg = 24, rad = 6) => new THREE.TorusGeometry(r, tube, rad, seg),
      gem: r => new THREE.OctahedronGeometry(r),
    };

    function canvasTexture(w, h, paint) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      paint(c.getContext('2d'), w, h);
      const t = new THREE.CanvasTexture(c);
      t.encoding = THREE.sRGBEncoding;
      t.anisotropy = 4;
      return t;
    }

    // One clock for every visual sequence, so a hidden tab pauses them together.
    const jobs = new Set();
    const tween = (seconds, fn, { delay = 0, ease = easeInOut, done } = {}) => {
      const job = { t: -delay, seconds: Math.max(0.001, seconds), fn, ease, done };
      jobs.add(job);
      return job;
    };
    const after = (seconds, fn) => tween(0.001, () => {}, { delay: seconds, done: fn });
    const cancel = job => jobs.delete(job);
    const due = [];
    function advance(dt) {
      due.length = 0;
      for (const job of jobs) due.push(job);
      for (let i = 0; i < due.length; i++) {
        const job = due[i];
        if (!jobs.has(job)) continue;
        job.t += dt;
        if (job.t < 0) continue;
        const k = Math.min(1, job.t / job.seconds);
        job.fn(job.ease(k), k);
        if (k >= 1 && jobs.delete(job)) job.done?.();
      }
    }

    return { THREE, col, baker, shapes, canvasTexture, tween, after, cancel, advance, materials, lerp, easeOut, easeInOut };
  }

  // Seeded jitter so the room looks the same on every visit.
  function noise(seed) {
    let a = seed;
    return () => ((a = (a * 16807) % 2147483647) / 2147483647);
  }

  function buildRoom(kit, scene) {
    const { shapes: S, THREE } = kit;
    const b = kit.baker(), rnd = noise(41);
    const BACK = -3.3, SIDE = 3.5;

    // Floorboards and the round rug under the table.
    for (let i = 0; i < 18; i++) {
      const tone = ['#4a2e1c', '#533420', '#43291a', '#5b3a24'][i % 4];
      b.add(S.box(0.4, 0.06, 8, 1, 1, 6), tone, { p: [-3.4 + i * 0.4, -0.03, -0.3] }, 'wood');
    }
    b.add(S.cyl(1.95, 1.95, 0.012, 40), '#5a1f24', { p: [0, 0.006, -0.1] });
    b.add(S.cyl(1.7, 1.7, 0.014, 40), '#7a3a2c', { p: [0, 0.008, -0.1] });
    b.add(S.cyl(1.5, 1.5, 0.016, 40), '#4f1c22', { p: [0, 0.01, -0.1] });

    // Lime plaster above, walnut wainscot and chair rail below.
    b.add(S.box(8, 3.4, 0.2, 8, 4), '#b49a78', { p: [0, 1.7, BACK - 0.1] });
    for (const s of [-1, 1]) b.add(S.box(0.2, 3.4, 8, 1, 4, 10), '#a88e6e', { p: [s * (SIDE + 0.1), 1.7, -0.3] });
    b.add(S.box(8, 0.95, 0.04), '#4a2b19', { p: [0, 0.475, BACK + 0.02] }, 'wood');
    b.add(S.box(8, 0.07, 0.1), '#6b4127', { p: [0, 0.98, BACK + 0.05] }, 'wood');
    for (let x = -3.4; x <= 3.4; x += 0.48) b.add(S.box(0.36, 0.62, 0.02), '#5a3520', { p: [x, 0.47, BACK + 0.05] }, 'wood');
    for (const s of [-1, 1]) {
      b.add(S.box(0.04, 0.95, 8), '#4a2b19', { p: [s * (SIDE - 0.02), 0.475, -0.3] }, 'wood');
      b.add(S.box(0.1, 0.07, 8), '#6b4127', { p: [s * (SIDE - 0.05), 0.98, -0.3] }, 'wood');
      for (let z = -2.9; z < 3; z += 0.5) b.add(S.box(0.02, 0.62, 0.38), '#5a3520', { p: [s * (SIDE - 0.05), 0.47, z] }, 'wood');
      // Oak posts in the corners and midway.
      for (const z of [BACK + 0.08, -0.9]) b.add(S.box(0.18, 3.2, 0.18), '#3a2214', { p: [s * (SIDE - 0.08), 1.6, z] }, 'wood');
    }
    // Dark ceiling beams.
    for (const z of [-2.7, -1.6, -0.3, 1.1]) b.add(S.box(7.2, 0.18, 0.2), '#2c1a10', { p: [0, 2.82, z] }, 'wood');
    b.add(S.box(7.2, 0.16, 0.14), '#3a2214', { p: [0, 2.3, BACK + 0.07] }, 'wood');

    // A wide arched hearth behind the far seat, so the fire shows around whoever sits there.
    const stones = ['#8c8176', '#776d65', '#9a9084', '#6c625b'];
    const HW = 0.82, HH = 1.04, arch = x => HH - (Math.abs(x) / HW) ** 4 * 0.24;
    for (let row = 0; row < 9; row++) for (let i = 0; i < 12; i++) {
      const x = -1.32 + i * 0.24 + (row % 2) * 0.06, y = 0.07 + row * 0.148;
      if (Math.abs(x) > 1.3 || (Math.abs(x) < HW + 0.06 && y < arch(x) + 0.05)) continue;
      b.add(S.box(0.225, 0.135, 0.22 + rnd() * 0.05), stones[Math.floor(rnd() * 4)], { p: [x, y, BACK + 0.11] });
    }
    for (let i = 0; i < 11; i++) {
      const x = (i / 10 - 0.5) * 2 * HW, slope = -0.96 * x ** 3 / HW ** 4;
      b.add(S.box(0.17, 0.11, 0.29), i % 2 ? '#a39789' : '#857a70', { p: [x, arch(x) + 0.045, BACK + 0.14], r: [0, 0, Math.atan(slope)] });
    }
    b.add(S.box(HW * 2, HH + 0.06, 0.12), '#0d0605', { p: [0, (HH + 0.06) / 2, BACK + 0.06] });
    b.add(S.box(2.85, 0.11, 0.44), '#4b2d19', { p: [0, 1.41, BACK + 0.2] }, 'wood');
    b.add(S.box(2.92, 0.04, 0.48), '#6b4127', { p: [0, 1.48, BACK + 0.2] }, 'lacquer');
    b.add(S.box(2.6, 0.08, 0.6), '#6c625b', { p: [0, 0.04, BACK + 0.3] });
    for (const x of [-0.62, 0.62]) {
      b.add(S.cyl(0.018, 0.018, 0.34, 6), '#38302e', { p: [x, 0.25, BACK + 0.44] }, 'metal');
      b.add(S.ball(0.045), '#b08a3e', { p: [x, 0.44, BACK + 0.44] }, 'metal');
      b.add(S.box(0.05, 0.05, 0.3), '#38302e', { p: [x, 0.11, BACK + 0.32] }, 'metal');
    }
    for (const [x, y, rz, len] of [[-0.3, 0.15, 0.2, 0.62], [0.3, 0.15, -0.24, 0.62], [0, 0.23, 0.04, 0.7], [-0.14, 0.31, -0.3, 0.44], [0.2, 0.3, 0.34, 0.4]])
      b.add(S.cyl(0.062, 0.074, len, 8), '#3a1f12', { p: [x, y, BACK + 0.24], r: [0, 0, Math.PI / 2 + rz] }, 'wood');
    for (let i = 0; i < 46; i++) b.add(S.gem(0.022 + rnd() * 0.024), ['#ff4a10', '#ff7a1f', '#ffc04a'][i % 3],
      { p: [-0.68 + rnd() * 1.36, 0.095 + rnd() * 0.055, BACK + 0.28 + rnd() * 0.18] }, 'glow');
    // Mantel ornaments: candlesticks, a ship's clock, pewter jugs.
    for (const x of [-1.05, 1.05]) {
      b.add(S.cyl(0.02, 0.05, 0.14, 8), '#b08a3e', { p: [x, 1.57, BACK + 0.2] }, 'metal');
      b.add(S.cyl(0.018, 0.018, 0.12, 8), '#f0e2c4', { p: [x, 1.7, BACK + 0.2] });
      b.add(S.gem(0.03), '#ffcf6e', { p: [x, 1.79, BACK + 0.2], s: [0.7, 1.6, 0.7] }, 'glow');
    }
    b.add(S.cyl(0.13, 0.13, 0.07, 20), '#b08a3e', { p: [-0.62, 1.64, BACK + 0.16], r: [Math.PI / 2, 0, 0] }, 'metal');
    b.add(S.cyl(0.1, 0.1, 0.075, 20), '#efe3c6', { p: [-0.62, 1.64, BACK + 0.17], r: [Math.PI / 2, 0, 0] });
    b.add(S.box(0.012, 0.07, 0.01), '#2b1a12', { p: [-0.62, 1.665, BACK + 0.215] });
    for (const [x, s] of [[0.56, 1], [0.74, 0.75]]) {
      b.add(S.cyl(0.05, 0.07, 0.15, 10), '#8f949c', { p: [x, 1.5 + 0.075 * s, BACK + 0.18], s }, 'metal');
      b.add(S.torus(0.04, 0.01, 12), '#8f949c', { p: [x + 0.065 * s, 1.5 + 0.08 * s, BACK + 0.18], s }, 'metal');
    }

    // Recessed wine and spirits rack on the left.
    const rx = -2.25;
    b.add(S.box(1.6, 1.3, 0.04), '#22140c', { p: [rx, 1.55, BACK + 0.02] }, 'wood');
    b.add(S.box(1.55, 0.02, 0.02), '#ffb347', { p: [rx, 2.17, BACK + 0.13] }, 'glow');
    for (const x of [-0.82, 0.82]) b.add(S.box(0.09, 1.42, 0.2), '#5a3520', { p: [rx + x, 1.55, BACK + 0.1] }, 'wood');
    for (const y of [0.98, 1.4, 1.82, 2.23]) b.add(S.box(1.7, 0.05, 0.22), '#6b4127', { p: [rx, y, BACK + 0.11] }, 'wood');
    const glass = ['#c97d1e', '#1f7a53', '#9e2436', '#d9a441', '#2b5f7a', '#7c2f52'];
    for (const y of [1.0, 1.42, 1.84]) for (let i = 0; i < 9; i++) {
      const x = rx - 0.68 + i * 0.17 + rnd() * 0.02, h = 0.17 + rnd() * 0.08, c = glass[Math.floor(rnd() * 6)];
      b.add(S.cyl(0.048, 0.052, h, 9), c, { p: [x, y + 0.025 + h / 2, BACK + 0.11] }, 'metal');
      b.add(S.cyl(0.016, 0.03, 0.09, 8), c, { p: [x, y + 0.07 + h, BACK + 0.11] }, 'metal');
      b.add(S.cyl(0.018, 0.018, 0.02, 8), '#d9c08a', { p: [x, y + 0.125 + h, BACK + 0.11] }, 'metal');
      b.add(S.box(0.066, 0.06, 0.01), '#efe0bd', { p: [x, y + 0.04 + h * 0.45, BACK + 0.162] });
    }
    // Barrels under the rack.
    for (const [x, z, s] of [[-2.85, -2.85, 1], [-2.25, -2.98, 0.86]]) {
      b.add(S.cyl(0.25, 0.25, 0.62, 14), '#6b4022', { p: [x, 0.31 * s, z], s }, 'wood');
      for (const y of [0.09, 0.31, 0.53]) b.add(S.torus(0.253, 0.012, 24), '#2d2a2c', { p: [x, y * s, z], r: [Math.PI / 2, 0, 0], s }, 'metal');
    }

    // Window frame toward the promenade (the night view is a painted pane, added below).
    const wx = 2.25, wy = 1.62;
    b.add(S.box(1.5, 0.1, 0.16), '#e9dcc0', { p: [wx, wy + 0.62, BACK + 0.08] });
    b.add(S.box(1.66, 0.09, 0.26), '#e9dcc0', { p: [wx, wy - 0.62, BACK + 0.13] });
    for (const x of [-0.7, -0.235, 0.235, 0.7]) b.add(S.box(Math.abs(x) > 0.5 ? 0.1 : 0.035, 1.24, Math.abs(x) > 0.5 ? 0.16 : 0.05),
      '#e9dcc0', { p: [wx + x, wy, BACK + 0.07] });
    b.add(S.box(1.4, 0.035, 0.05), '#e9dcc0', { p: [wx, wy + 0.08, BACK + 0.07] });
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++)
      b.add(S.cyl(0.05, 0.07, 1.28 - i * 0.02, 6), i % 2 ? '#7c2b34' : '#6a222c', { p: [wx + s * (0.84 + i * 0.09), wy - 0.02, BACK + 0.14] });
    b.add(S.cyl(0.014, 0.014, 2.1, 6), '#b08a3e', { p: [wx, wy + 0.66, BACK + 0.2], r: [0, 0, Math.PI / 2] }, 'metal');
    // Window box geraniums, matching the cottage outside.
    for (let i = 0; i < 11; i++) b.add(S.gem(0.04), i % 3 ? '#e66a7c' : '#4f8a4a',
      { p: [wx - 0.6 + i * 0.12, wy - 0.53 + rnd() * 0.04, BACK + 0.2] });

    // Framed art: gilt frames; the canvases share one texture atlas.
    const frames = [[-1.32, 1.82, 0.34, 0.44, BACK], [1.32, 1.82, 0.34, 0.44, BACK], [0, 1.93, 0.72, 0.48, BACK]];
    for (const [x, y, w, h, z] of frames) {
      b.add(S.box(w + 0.09, h + 0.09, 0.05), '#a9833a', { p: [x, y, z + 0.03] }, 'metal');
      b.add(S.box(w + 0.03, h + 0.03, 0.06), '#5a3d18', { p: [x, y, z + 0.035] }, 'wood');
    }
    // Side-wall lanterns, a coat hook with a sailor's cap, a dartboard.
    for (const s of [-1, 1]) for (const z of [-2.2, 0.2]) {
      const x = s * (SIDE - 0.14);
      b.add(S.box(0.2, 0.03, 0.03), '#2f2a2c', { p: [s * (SIDE - 0.1), 1.93, z] }, 'metal');
      b.add(S.box(0.13, 0.17, 0.13), '#ffb95e', { p: [x, 1.78, z] }, 'glow');
      for (const dx of [-0.07, 0.07]) for (const dz of [-0.07, 0.07]) b.add(S.box(0.014, 0.2, 0.014), '#2f2a2c', { p: [x + dx, 1.78, z + dz] }, 'metal');
      b.add(S.cone(0.13, 0.09, 4), '#2f2a2c', { p: [x, 1.92, z], r: [0, Math.PI / 4, 0] }, 'metal');
      b.add(S.box(0.16, 0.025, 0.16), '#2f2a2c', { p: [x, 1.68, z] }, 'metal');
    }
    for (const [r, c] of [[0.26, '#3a2214'], [0.22, '#e9dcc0'], [0.16, '#9e2436'], [0.1, '#e9dcc0'], [0.045, '#1f7a53']])
      b.add(S.cyl(r, r, 0.04 + (0.26 - r) * 0.1, 24), c, { p: [-SIDE + 0.05, 1.55, -1.55], r: [0, 0, Math.PI / 2] });
    // Baked ambience: dim corners and rafters, a warm bounce around the hearth.
    const clamp = v => Math.max(0, Math.min(1, v));
    // The side-wall sconces are painted into the vertices instead of being real lights.
    const sconce = (y, z) => Math.max(clamp(1 - Math.hypot(y - 1.78, z + 2.2) / 1.5), clamp(1 - Math.hypot(y - 1.78, z - 0.2) / 1.5));
    scene.add(b.build({ shade: (x, y, z) => {
      const corner = clamp((Math.abs(x) - 1.5) / 2.1), high = clamp((y - 1.7) / 1.5), near = clamp((z - 0.6) / 2.4);
      const hearth = clamp(1 - Math.hypot(x * 0.8, (y - 0.5) * 1.1) / 2.1) * clamp((-z - 2.2) / 0.8);
      const k = (1 - corner * 0.5) * (1 - high * 0.42) * (1 - near * 0.35) * (1 + hearth * 0.75);
      const glow = Math.abs(x) > 2.5 ? sconce(y, z) * clamp((Math.abs(x) - 2.5) / 0.8) : 0;
      return glow ? [k + glow * 1.6, k + glow * 0.9, k + glow * 0.35] : k;
    } }));

    // Painted panes: night promenade and the paintings.
    const night = kit.canvasTexture(512, 448, (c, w, h) => {
      const sky = c.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#141a45'); sky.addColorStop(0.6, '#3d3474'); sky.addColorStop(1, '#8a5a86');
      c.fillStyle = sky; c.fillRect(0, 0, w, h);
      const r = noise(7);
      for (let i = 0; i < 110; i++) { c.fillStyle = `rgba(255,246,214,${0.3 + r() * 0.7})`; c.fillRect(r() * w, r() * h * 0.62, 2, 2); }
      c.fillStyle = '#ffeec0'; c.beginPath(); c.arc(400, 82, 34, 0, 7); c.fill();
      c.fillStyle = '#1e1c3f'; c.beginPath(); c.moveTo(0, 310); c.quadraticCurveTo(160, 230, 300, 300); c.quadraticCurveTo(420, 250, w, 300); c.lineTo(w, h); c.lineTo(0, h); c.fill();
      for (const [x, y, s] of [[40, 300, 1], [180, 320, 0.8], [330, 305, 1.1]]) {
        c.fillStyle = '#171432'; c.fillRect(x, y, 92 * s, 90 * s);
        c.beginPath(); c.moveTo(x - 10, y); c.lineTo(x + 46 * s, y - 46 * s); c.lineTo(x + 102 * s, y); c.fill();
        c.fillStyle = '#ffcf6e'; c.fillRect(x + 16 * s, y + 22 * s, 20 * s, 24 * s); c.fillRect(x + 56 * s, y + 22 * s, 20 * s, 24 * s);
      }
      for (let x = 20; x < w; x += 96) {
        c.fillStyle = '#100e26'; c.fillRect(x, 340, 5, 108);
        const g = c.createRadialGradient(x + 2, 338, 2, x + 2, 338, 34);
        g.addColorStop(0, '#fff0bd'); g.addColorStop(1, 'rgba(255,190,90,0)');
        c.fillStyle = g; c.fillRect(x - 34, 304, 72, 70);
      }
    });
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.34, 1.18), new THREE.MeshBasicMaterial({ map: night }));
    pane.position.set(wx, wy, BACK + 0.012);
    scene.add(pane);

    const art = kit.canvasTexture(1024, 512, (c, w, h) => {
      const portrait = (x, coat, mask) => {
        const g = c.createRadialGradient(x + 128, 200, 20, x + 128, 256, 300);
        g.addColorStop(0, '#6d5430'); g.addColorStop(1, '#1d130c');
        c.fillStyle = g; c.fillRect(x, 0, 256, h);
        c.fillStyle = coat; c.beginPath(); c.moveTo(x + 30, h); c.quadraticCurveTo(x + 128, 230, x + 226, h); c.fill();
        c.fillStyle = '#e8b98a'; c.fillRect(x + 82, 150, 92, 118);
        c.fillStyle = mask; c.fillRect(x + 76, 140, 104, 70);
        c.beginPath(); c.moveTo(x + 76, 150); c.lineTo(x + 92, 84); c.lineTo(x + 120, 142); c.fill();
        c.beginPath(); c.moveTo(x + 180, 150); c.lineTo(x + 164, 84); c.lineTo(x + 136, 142); c.fill();
        c.fillStyle = '#ffe9a8'; c.fillRect(x + 98, 166, 16, 8); c.fillRect(x + 142, 166, 16, 8);
      };
      portrait(0, '#5b2333', '#b5562a');
      portrait(256, '#1f4a46', '#7d818c');
      const sea = c.createLinearGradient(0, 0, 0, h);
      sea.addColorStop(0, '#e8a46a'); sea.addColorStop(0.55, '#b35f5c'); sea.addColorStop(0.56, '#31566a'); sea.addColorStop(1, '#152c3a');
      c.fillStyle = sea; c.fillRect(512, 0, 512, h);
      c.fillStyle = '#ffe2a0'; c.beginPath(); c.arc(880, 210, 56, 0, 7); c.fill();
      c.fillStyle = '#2b1a18'; c.beginPath(); c.moveTo(620, 330); c.lineTo(840, 330); c.lineTo(800, 385); c.lineTo(660, 385); c.fill();
      c.fillRect(726, 90, 9, 240);
      c.fillStyle = '#f0e2c4'; c.beginPath(); c.moveTo(740, 100); c.quadraticCurveTo(860, 200, 740, 300); c.fill();
      c.beginPath(); c.moveTo(720, 130); c.quadraticCurveTo(630, 230, 640, 300); c.lineTo(720, 300); c.fill();
    });
    const artMat = new THREE.MeshLambertMaterial({ map: art, emissive: 0xffffff, emissiveMap: art, emissiveIntensity: 0.12 });
    const hung = { position: [], normal: [], uv: [] };
    for (const [x, y, w, h, u0, u1] of [[-1.32, 1.82, 0.34, 0.44, 0, 0.25], [1.32, 1.82, 0.34, 0.44, 0.25, 0.5], [0, 1.93, 0.72, 0.48, 0.5, 1]]) {
      const g = new THREE.PlaneGeometry(w, h).toNonIndexed(), uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, u0 + uv.getX(i) * (u1 - u0));
      g.translate(x, y, BACK + 0.07);
      for (const name of Object.keys(hung)) hung[name].push(...g.attributes[name].array);
      g.dispose();
    }
    const paintings = new THREE.BufferGeometry();
    for (const [name, values] of Object.entries(hung))
      paintings.setAttribute(name, new THREE.Float32BufferAttribute(values, name === 'uv' ? 2 : 3));
    scene.add(new THREE.Mesh(paintings, artMat));
  }

  function buildTable(kit, scene) {
    const { shapes: S, THREE } = kit;
    const b = kit.baker(), rnd = noise(9);
    const Y = TABLE_Y, flat = [Math.PI / 2, 0, 0];
    b.add(S.cyl(TABLE_R, TABLE_R - 0.05, 0.075, 40), '#3b2214', { p: [0, Y - 0.05, 0] }, 'wood');
    b.add(S.torus(TABLE_R - 0.06, 0.062, 64, 10), '#4e2e1a', { p: [0, Y - 0.012, 0], r: flat }, 'lacquer');
    b.add(S.torus(TABLE_R - 0.012, 0.012, 64), '#8a5a30', { p: [0, Y + 0.018, 0], r: flat }, 'lacquer');
    b.add(S.torus(TABLE_R - 0.125, 0.012, 48), '#b08a3e', { p: [0, Y + 0.004, 0], r: flat }, 'metal');
    for (let i = 0; i < 16; i++) {
      const a = (i + 0.5) / 16 * Math.PI * 2;
      b.add(S.ball(0.022, 8, 6), '#e0b85a', { p: [Math.cos(a) * (TABLE_R - 0.055), Y + 0.047, Math.sin(a) * (TABLE_R - 0.055)] }, 'metal');
    }
    // Turned pedestal and four claw feet.
    b.add(S.cyl(0.2, 0.3, 0.3, 12), '#3b2214', { p: [0, 0.55, 0] }, 'wood');
    b.add(S.cyl(0.13, 0.13, 0.3, 10), '#4e2e1a', { p: [0, 0.3, 0] }, 'wood');
    b.add(S.cyl(0.24, 0.2, 0.09, 12), '#3b2214', { p: [0, 0.14, 0] }, 'wood');
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + Math.PI / 4;
      b.add(S.box(0.55, 0.09, 0.13), '#3b2214', { p: [Math.cos(a) * 0.36, 0.06, Math.sin(a) * 0.36], r: [0, -a, 0] }, 'wood');
    }

    // Candles around the centre: a brass dish, a dripping wax column and its wick.
    const candles = [[-0.37, -0.24, 0.17], [-0.29, -0.33, 0.11], [-0.45, -0.32, 0.085]];
    b.add(S.cyl(0.17, 0.14, 0.018, 24), '#a9833a', { p: [-0.37, Y + 0.012, -0.29] }, 'metal');
    b.add(S.torus(0.165, 0.009, 28), '#c9a24e', { p: [-0.37, Y + 0.024, -0.29], r: flat }, 'metal');
    // Candelabra: a footed brass stem, an arm and a drip cup for each candle.
    b.add(S.cyl(0.03, 0.075, 0.05, 14), '#a9833a', { p: [-0.37, Y + 0.035, -0.29] }, 'metal');
    b.add(S.ball(0.028), '#c9a24e', { p: [-0.37, Y + 0.068, -0.29] }, 'metal');
    for (const [x, z] of candles) {
      const dx = x + 0.37, dz = z + 0.29;
      b.add(S.box(Math.hypot(dx, dz), 0.012, 0.018), '#b08a3e',
        { p: [(x - 0.37) / 2, Y + 0.032, (z - 0.29) / 2], r: [0, -Math.atan2(dz, dx), 0] }, 'metal');
      b.add(S.cyl(0.05, 0.032, 0.018, 14), '#c9a24e', { p: [x, Y + 0.03, z] }, 'metal');
    }
    for (const [x, z, h] of candles) {
      b.add(S.cyl(0.033, 0.038, h, 10), '#efe0bb', { p: [x, Y + 0.02 + h / 2, z] });
      for (let i = 0; i < 9; i++) {
        const a = rnd() * 6.3, low = i < 4;
        b.add(S.ball(0.008 + rnd() * 0.006, 6, 4), '#f5e8c8', { p: [x + Math.cos(a) * 0.037,
          Y + (low ? 0.04 + rnd() * 0.012 : 0.02 + h - rnd() * 0.05), z + Math.sin(a) * 0.037], s: [1, low ? 0.6 : 1.5, 1] });
      }
      for (let i = 0; i < 4; i++) {
        const a = rnd() * 6.3, d = 0.03 + rnd() * 0.05;
        b.add(S.cyl(0.006, 0.01, d, 5), '#f5e8c8', { p: [x + Math.cos(a) * 0.034, Y + 0.02 + h - d / 2, z + Math.sin(a) * 0.034] });
      }
      b.add(S.cyl(0.004, 0.004, 0.02, 4), '#2b1a12', { p: [x, Y + 0.03 + h, z] });
    }

    // Ruby wine goblets: brass foot and stem, dark wine, a clear bowl.
    for (const [x, z] of [[0.66, 0.4]]) {
      b.add(S.cyl(0.04, 0.046, 0.008, 18), '#c9a24e', { p: [x, Y + 0.006, z] }, 'metal');
      b.add(S.cyl(0.007, 0.009, 0.06, 8), '#c9a24e', { p: [x, Y + 0.04, z] }, 'metal');
      b.add(S.cyl(0.038, 0.014, 0.042, 16), '#8e0f2a', { p: [x, Y + 0.092, z] }, 'lacquer');
      b.add(S.cyl(0.046, 0.016, 0.078, 16, true), '#f4e6da', { p: [x, Y + 0.108, z] }, 'glass');
      b.add(S.torus(0.046, 0.003, 20), '#e8cf8a', { p: [x, Y + 0.147, z], r: flat }, 'metal');
    }
    // Crystal decanter.
    b.add(S.cyl(0.06, 0.066, 0.085, 8), '#7d0d25', { p: [-0.1, Y + 0.05, -0.7] }, 'lacquer');
    b.add(S.cyl(0.07, 0.076, 0.15, 8), '#eef4f6', { p: [-0.1, Y + 0.083, -0.7] }, 'glass');
    b.add(S.cyl(0.022, 0.066, 0.06, 8), '#eef4f6', { p: [-0.1, Y + 0.188, -0.7] }, 'glass');
    b.add(S.cyl(0.02, 0.02, 0.055, 8), '#eef4f6', { p: [-0.1, Y + 0.245, -0.7] }, 'glass');
    b.add(S.gem(0.034), '#e8f2ff', { p: [-0.1, Y + 0.3, -0.7] }, 'lacquer');
    // Embossed poker chips with ivory edge spots.
    for (const [x, z, n, tone] of [[0.63, -0.44, 8, '#9e1f30'], [0.73, -0.37, 5, '#1c1a20'], [0.59, -0.33, 3, '#14573f'], [-0.66, 0.42, 4, '#9e1f30']])
      for (let i = 0; i < n; i++) {
        const cx = x + rnd() * 0.006, cz = z + rnd() * 0.006, y = Y + 0.008 + i * 0.012;
        b.add(S.cyl(0.035, 0.035, 0.011, 18), tone, { p: [cx, y, cz] }, 'lacquer');
        for (let k = 0; k < 4; k++) {
          const a = k * Math.PI / 2 + i * 0.5;
          b.add(S.box(0.008, 0.0112, 0.013), '#f3e7c6', { p: [cx + Math.cos(a) * 0.032, y, cz + Math.sin(a) * 0.032], r: [0, -a, 0] });
        }
        if (i === n - 1) b.add(S.torus(0.019, 0.0025, 18), '#e0b85a', { p: [cx, y + 0.007, cz], r: flat }, 'metal');
      }
    // A pair of ivory dice.
    for (const [x, z, yaw] of [[0.55, 0.5, 0.4], [0.47, 0.57, -0.7]]) {
      b.add(S.box(0.048, 0.048, 0.048), '#f2e6c8', { p: [x, Y + 0.027, z], r: [0, yaw, 0] }, 'lacquer');
      for (const [u, v] of [[0, 0], [-1, -1], [1, 1], [-1, 1], [1, -1]]) {
        const du = u * 0.013, dv = v * 0.013;
        b.add(S.ball(0.0045, 6, 4), '#3a1014', { p: [x + du * Math.cos(yaw) + dv * Math.sin(yaw), Y + 0.052,
          z - du * Math.sin(yaw) + dv * Math.cos(yaw)] });
      }
    }
    // Ornate brass ashtray with a resting cigar.
    const tray = [-0.5, 0.63];
    b.add(S.cyl(0.078, 0.062, 0.016, 24), '#8a6a2e', { p: [tray[0], Y + 0.011, tray[1]] }, 'metal');
    b.add(S.torus(0.076, 0.009, 28), '#d0a64e', { p: [tray[0], Y + 0.021, tray[1]], r: flat }, 'metal');
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2;
      b.add(S.ball(0.008, 6, 4), '#e0b85a', { p: [tray[0] + Math.cos(a) * 0.076, Y + 0.027, tray[1] + Math.sin(a) * 0.076] }, 'metal');
    }
    b.add(S.cyl(0.011, 0.012, 0.11, 8), '#6b3f22', { p: [tray[0] + 0.02, Y + 0.036, tray[1]], r: [0, 0.5, Math.PI / 2] });
    b.add(S.ball(0.0115, 8, 6), '#ff7a2a', { p: [tray[0] - 0.028, Y + 0.036, tray[1] + 0.026] }, 'glow');

    // The little brass mirror at front-left, for trying on masks.
    const mirror = [-0.86, 0.36];
    const face = Math.atan2(-mirror[0], 1.75 - mirror[1]);
    b.add(S.cyl(0.075, 0.095, 0.025, 16), '#a9833a', { p: [mirror[0], Y + 0.015, mirror[1]] }, 'metal');
    b.add(S.cyl(0.012, 0.012, 0.08, 8), '#a9833a', { p: [mirror[0], Y + 0.06, mirror[1]] }, 'metal');
    b.add(S.torus(0.12, 0.016, 32), '#d0a64e', { p: [mirror[0], Y + 0.22, mirror[1]], r: [0, face, 0] }, 'metal');
    b.add(S.cyl(0.115, 0.115, 0.012, 32), '#26313c', { p: [mirror[0] - Math.sin(face) * 0.012, Y + 0.22, mirror[1] - Math.cos(face) * 0.012],
      r: [Math.PI / 2, 0, -face] }, 'metal');
    scene.add(b.build({ cast: true, receive: true }));

    const felt = kit.canvasTexture(512, 512, c => {
      const w = 1024, h = w / 2;
      c.scale(0.5, 0.5);                                            // the design is drawn at 1024
      const g = c.createRadialGradient(h, h, 40, h, h, h);
      g.addColorStop(0, '#17634a'); g.addColorStop(0.7, '#0f4a38'); g.addColorStop(1, '#0a3125');
      c.fillStyle = g; c.fillRect(0, 0, w, w);
      const tile = document.createElement('canvas');
      tile.width = tile.height = 64;
      const t = tile.getContext('2d'), r = noise(3);
      for (let x = 1; x < 64; x += 4) { t.fillStyle = 'rgba(190,255,225,0.05)'; t.fillRect(x, 0, 1, 64); }
      for (let y = 3; y < 64; y += 4) { t.fillStyle = 'rgba(0,0,0,0.10)'; t.fillRect(0, y, 64, 1); }
      for (let i = 0; i < 90; i++) {
        t.fillStyle = r() > 0.5 ? 'rgba(180,255,220,0.08)' : 'rgba(0,0,0,0.12)';
        t.fillRect(r() * 62, r() * 62, r() > 0.5 ? 3 : 1, r() > 0.5 ? 1 : 3);
      }
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.fillStyle = c.createPattern(tile, 'repeat');
      c.fillRect(0, 0, 512, 512);
      c.restore();
      const edge = c.createRadialGradient(h, h, h * 0.55, h, h, h);
      edge.addColorStop(0, 'rgba(0,0,0,0)'); edge.addColorStop(1, 'rgba(0,0,0,0.55)');
      c.fillStyle = edge; c.fillRect(0, 0, w, w);
      c.strokeStyle = '#c9a24e';
      for (const [rad, lw] of [[456, 7], [436, 2], [190, 4], [176, 1.5]]) { c.lineWidth = lw; c.beginPath(); c.arc(h, h, rad, 0, 7); c.stroke(); }
      c.fillStyle = '#c9a24e';
      for (let i = 0; i < 24; i++) {
        const a = i / 24 * Math.PI * 2;
        c.save(); c.translate(h + Math.cos(a) * 446, h + Math.sin(a) * 446); c.rotate(a + Math.PI / 4); c.fillRect(-5, -5, 10, 10); c.restore();
      }
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.globalAlpha = 0.55; c.font = 'bold 54px serif';
      c.fillText('骗 子 酒 馆', h, h + 250);
      c.font = '30px serif'; c.fillText('· THE ROSE COTTAGE ·', h, h + 306);
    });
    const top = new THREE.Mesh(new THREE.CircleGeometry(TABLE_R - 0.12, 48),
      new THREE.MeshLambertMaterial({ map: felt }));
    top.rotation.x = -Math.PI / 2;
    top.position.y = Y + 0.001;
    top.receiveShadow = true;
    scene.add(top);
    return { candles: candles.map(([x, z, h]) => [x, Y + 0.065 + h, z]), mirror: [mirror[0], Y + 0.22, mirror[1]], face,
      tray: [tray[0], Y + 0.04, tray[1]] };
  }

  function create(canvas, { reducedMotion = false } = {}) {
    const THREE = globalThis.THREE;
    if (!THREE) return null;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    } catch { return null; }
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = false;            // contact shadows are painted discs: no second pass
    // Pixel ratio governor: step down when frames run long, back up only once they are comfortably short.
    const cap = Math.min(1.5, globalThis.devicePixelRatio || 1);
    const ladder = [cap, ...[1.15, 1].filter(v => v < cap)];
    const ring = new Float32Array(20);
    const pace = { rung: 0, at: 0, count: 0, sum: 0, avg: 0, slow: 0, fast: 0, steady: 0, retries: 0, cooldown: 60 };
    renderer.setPixelRatio(cap);

    const kit = toolkit(THREE), { shapes: S, tween, lerp } = kit;
    const scene = new THREE.Scene();
    scene.background = kit.col('#140c08');
    scene.fog = new THREE.FogExp2(kit.col('#140c08').getHex(), 0.075);
    const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 30);

    buildRoom(kit, scene);
    const table = buildTable(kit, scene);

    // ---- lights: hemisphere, spot, moon, hearth, candle. The muzzle light only exists while flashing.
    const hemi = new THREE.HemisphereLight(0xffe2bd, 0x2a1a24, 0.46);
    const moon = new THREE.DirectionalLight(0x86a0ff, 0.5);                  // rims the right-hand seat
    moon.position.set(3, 1.9, -1.9);
    scene.add(hemi, moon);
    const point = (color, intensity, distance, x, y, z) => {
      const l = new THREE.PointLight(color, intensity, distance, 1.6);
      l.position.set(x, y, z);
      scene.add(l);
      return l;
    };
    const candle = point(0xff9a3c, 0.8, 3.2, -0.37, 1.14, -0.24);
    const fire = point(0xff721f, 2.5, 4.6, 0, 0.65, -2.7);
    const muzzle = point(0xffd9a0, 0, 4, 0, 1.1, 0);      // always present, dark: one shader set for good

    const spot = new THREE.SpotLight(0xffd196, 1.8, 7, 0.66, 0.68, 1);
    spot.position.set(0, 2.55, 0.15);
    scene.add(spot, spot.target);

    // ---- chandelier
    const chandelier = new THREE.Group();
    chandelier.position.set(0, 2.9, -0.95);
    {
      const b = kit.baker(), flat = [Math.PI / 2, 0, 0];
      b.add(S.cyl(0.012, 0.012, 0.8, 6), '#2f2a2c', { p: [0, -0.38, 0] }, 'metal');
      b.add(S.torus(0.34, 0.018, 36), '#3a3134', { p: [0, -0.82, 0], r: flat }, 'metal');
      b.add(S.torus(0.14, 0.012, 24), '#b08a3e', { p: [0, -0.76, 0], r: flat }, 'metal');
      b.add(S.ball(0.055), '#b08a3e', { p: [0, -0.8, 0] }, 'metal');
      b.add(S.cone(0.035, 0.1, 8), '#b08a3e', { p: [0, -0.89, 0], r: [Math.PI, 0, 0] }, 'metal');
      for (let i = 0; i < 6; i++) {
        const a = i / 6 * Math.PI * 2, x = Math.cos(a) * 0.34, z = Math.sin(a) * 0.34;
        b.add(S.box(0.34, 0.012, 0.012), '#3a3134', { p: [x / 2, -0.81, z / 2], r: [0, -a, 0] }, 'metal');
        b.add(S.cyl(0.04, 0.02, 0.025, 8), '#b08a3e', { p: [x, -0.8, z] }, 'metal');
        b.add(S.cyl(0.015, 0.015, 0.09, 8), '#f0e2c4', { p: [x, -0.745, z] });
        b.add(S.gem(0.024), '#ffd27a', { p: [x, -0.665, z], s: [0.7, 1.6, 0.7] }, 'glow');
      }
      chandelier.add(b.build());
    }
    scene.add(chandelier);

    // ---- flames, halos, dust and smoke
    const soft = kit.canvasTexture(128, 128, (c, w) => {
      const g = c.createRadialGradient(w / 2, w / 2, 2, w / 2, w / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.45, 'rgba(255,255,255,0.38)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.fillRect(0, 0, w, w);
    });
    const additive = (color, opacity) => ({ color: kit.col(color), transparent: true, opacity,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const flames = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.018, 1), new THREE.MeshBasicMaterial(additive('#ffd58a', 0.95)), 3);
    flames.frustumCulled = false;
    scene.add(flames);
    const spots = [[-0.37, 1.02, -0.29, 0.62], [-3.36, 1.78, -2.2, 0.8], [3.36, 1.78, -2.2, 0.8], [0, 0.48, -2.74, 2.1]];
    const halos = spots.map(([x, y, z, s]) => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: soft, ...additive('#ff9a3c', 0.3) }));
      sprite.position.set(x, y, z);
      sprite.scale.setScalar(s);
      scene.add(sprite);
      return sprite;
    });
    const FLAMES = 12, OUTER = 8;
    const tongues = new THREE.InstancedMesh(new THREE.ConeGeometry(0.095, 0.46, 6), new THREE.MeshBasicMaterial(additive('#ffffff', 0.5)), FLAMES);
    tongues.frustumCulled = false;
    for (let i = 0; i < FLAMES; i++) tongues.setColorAt(i, kit.col(i < OUTER ? '#ff5a10' : '#ffb030'));
    scene.add(tongues);
    const dummy = new THREE.Object3D(), rnd = noise(17);

    const dustGeo = new THREE.BufferGeometry(), dust = new Float32Array(144), seeds = [];
    for (let i = 0; i < 48; i++) seeds.push([(rnd() - 0.5) * 2.6, 0.85 + rnd() * 1.5, (rnd() - 0.5) * 2.6, rnd() * 6.3]);
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dust, 3));
    const motes = new THREE.Points(dustGeo, new THREE.PointsMaterial({ map: soft, size: 0.018, sizeAttenuation: true, ...additive('#ffd58a', 0.6) }));
    motes.frustumCulled = false;
    scene.add(motes);

    // Contact shadows: soft dark discs just above the felt and floor.
    const shade = new THREE.MeshBasicMaterial({ map: soft, color: kit.col('#090402'), transparent: true, opacity: 0.5,
      depthWrite: false, toneMapped: false });
    const disc = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    // One disc of the given radius, for things that move (seats, mugs, the revolver).
    function contactShadow(radius) {
      const mesh = new THREE.Mesh(disc, shade);
      mesh.scale.set(radius * 3, 1, radius * 3);
      mesh.renderOrder = -1;
      return mesh;
    }
    const resting = [[-0.37, -0.29, 0.2], [-0.1, -0.7, 0.085], [0.66, 0.4, 0.055], [-0.5, 0.63, 0.085], [-0.86, 0.36, 0.11],
      [0.66, -0.39, 0.12], [0.51, 0.535, 0.07]].map(([x, z, r]) => [x, TABLE_Y + 0.003, z, r]);
    resting.push([0, 0.021, 0, 0.62]);                                // under the table's feet
    const grounded = new THREE.InstancedMesh(disc, shade, resting.length), place = new THREE.Object3D();
    resting.forEach(([x, y, z, r], i) => {
      place.position.set(x, y, z);
      place.scale.set(r * 3, 1, r * 3);
      place.updateMatrix();
      grounded.setMatrixAt(i, place.matrix);
    });
    grounded.renderOrder = -1;
    grounded.frustumCulled = false;
    scene.add(grounded);

    // Additive glints: candle wicks, chandelier crown, hearth sparks and the ashtray's smoke.
    function glows(positions, size, color, opacity, parent = scene) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions.flat(), 3));
      const points = new THREE.Points(g, new THREE.PointsMaterial({ map: soft, size, sizeAttenuation: true, ...additive(color, opacity) }));
      points.frustumCulled = false;
      parent.add(points);
      return points;
    }
    const wicks = glows(table.candles, 0.17, '#ffb257', 0.75);
    const crown = glows(Array.from({ length: 6 }, (_, i) => [Math.cos(i / 6 * Math.PI * 2) * 0.34, -0.66, Math.sin(i / 6 * Math.PI * 2) * 0.34]),
      0.19, '#ffb257', 0.6, chandelier);
    const embers = Array.from({ length: 28 }, () => [rnd(), rnd(), rnd() * 6.3]);
    const sparks = glows(embers.map(() => [0, 0, -3]), 0.035, '#ffa040', 0.9);
    const wisps = glows(Array.from({ length: 12 }, () => table.tray), 0.07, '#8a8078', 0.3);
    const moonbeam = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 2.4),
      new THREE.MeshBasicMaterial({ map: soft, side: THREE.DoubleSide, fog: false, ...additive('#7d9cff', 0.16) }));
    moonbeam.position.set(1.85, 1.2, -2.2);
    moonbeam.rotation.set(-0.8, -0.25, -0.62);
    scene.add(moonbeam);
    const burst = new THREE.Sprite(new THREE.SpriteMaterial({ map: soft, depthTest: false, ...additive('#ffe2a8', 1) }));
    burst.visible = false;
    burst.renderOrder = 5;
    scene.add(burst);

    const smoke = Array.from({ length: 3 }, (_, i) => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: soft, color: kit.col('#b9a795'), transparent: true, opacity: 0.05, depthWrite: false }));
      sprite.userData = { phase: i / 3, x: -1.3 + i * 1.3, z: -1.9 + i * 0.3 };
      scene.add(sprite);
      return sprite;
    });

    function puff(position) {
      for (let i = 0; i < 3; i++) {
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: soft, color: kit.col('#cfc4ba'), transparent: true, opacity: 0, depthWrite: false }));
        sprite.position.copy(position);
        scene.add(sprite);
        const dx = (i - 1) * 0.12;
        tween(2.2, (_, k) => {
          sprite.position.set(position.x + dx * k, position.y + k * (0.45 + i * 0.1), position.z);
          sprite.scale.setScalar(0.1 + k * 0.6);
          sprite.material.opacity = 0.42 * Math.sin(Math.PI * Math.min(1, k * 1.1)) * (1 - k * 0.4);
        }, { delay: i * 0.09, done: () => { scene.remove(sprite); sprite.material.dispose(); } });
      }
    }

    // ---- camera
    const view = {
      portrait: false, seat: new THREE.Vector3(0, 1.62, 1.75), aim: new THREE.Vector3(0, 0.95, -0.25),
      glide: reducedMotion ? 1 : 0, px: 0, py: 0, tx: 0, ty: 0, holdYaw: 0, holdPitch: 0, yaw: 0, pitch: 0, shake: 0, sink: 0, down: false,
    };
    const eye = new THREE.PerspectiveCamera(52, 1, 0.1, 30), ray = new THREE.Vector3();
    // How far the head turned since the last frame, so hand-held things can turn with it.
    const turn = new THREE.Quaternion(), before = new THREE.Quaternion(), VERTICAL = new THREE.Vector3(0, 1, 0);
    function aimEye() {
      eye.position.copy(view.seat);
      eye.lookAt(view.aim);
      eye.rotateOnWorldAxis(VERTICAL, view.yaw);
      eye.rotateX(-view.pitch);
      eye.updateMatrixWorld();
    }
    let seats = 4;
    // Place `local` (0 is you, then clockwise) at a table of `count`: 360/count degrees apart.
    function seatPosition(local, count = seats, portrait = view.portrait, out = new THREE.Vector3()) {
      if (!local) return out.set(0, 0, 1.6);
      if (2 * local === count) return out.set(0, 0, -1.52);
      const side = local === 1 ? -1 : 1;
      if (count === 3) return out.set(side * (portrait ? 0.9 : 1.32), 0, portrait ? -0.94 : -0.76);
      return out.set(side * (portrait ? 0.98 : 1.32), 0, -0.52);
    }
    let still = reducedMotion;
    const layoutListeners = [];
    function resize(width = globalThis.innerWidth || 1280, height = globalThis.innerHeight || 720) {
      renderer.setSize(width, height, false);
      camera.aspect = width / Math.max(1, height);
      view.portrait = camera.aspect < 0.82;
      camera.fov = view.portrait ? 80 : camera.aspect < 1.35 ? 62 : 54;
      view.seat.set(0, view.portrait ? 1.82 : 1.7, view.portrait ? 2.8 : camera.aspect < 1.35 ? 2.15 : 1.95);
      view.aim.set(0, view.portrait ? 0.86 : 1.08, -0.25);
      camera.updateProjectionMatrix();
      eye.fov = camera.fov;
      eye.aspect = camera.aspect;
      eye.updateProjectionMatrix();
      aimEye();
      before.copy(eye.quaternion);
      for (const fn of layoutListeners) fn(view.portrait);
    }
    // A point on screen (NDC) at `distance` from the resting camera: anchors first-person props.
    function anchor(nx, ny, distance, out = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }) {
      ray.set(nx, ny, 0.5).unproject(eye).sub(eye.position).normalize();
      out.position.copy(eye.position).addScaledVector(ray, distance);
      out.quaternion.copy(eye.quaternion);
      return out;
    }

    // ---- mood of the room
    const mood = { dim: 1, cone: 0.66, x: 0, z: 0 };
    let moodJob = null;
    // Narrow the chandelier onto `target` and hush the rest of the room; null restores it.
    function focus(target, level = 0.15, seconds = 0.45) {
      if (moodJob) kit.cancel(moodJob);
      const from = { ...mood };
      const to = target ? { dim: level, cone: level < 0.12 ? 0.24 : 0.34, x: target.x, z: target.z } : { dim: 1, cone: 0.66, x: 0, z: 0 };
      moodJob = tween(seconds, k => { for (const key of Object.keys(to)) mood[key] = lerp(from[key], to[key], k); });
    }

    let time = 0, t = 0;
    const flicker = i => (still ? 1 : 0.86 + Math.sin(t * 11 + i * 2.1) * 0.07 + Math.sin(t * 23.7 + i * 5) * 0.05 + Math.sin(t * 4.3 + i) * 0.04);
    function update(dt) {
      time += dt;
      kit.advance(dt);
      t = still ? 0 : time;
      const d = mood.dim;
      // Hushed: the room falls away, but faces keep enough fill to read.
      hemi.intensity = 0.46 * (0.2 + 0.8 * d);
      moon.intensity = 0.5 * (0.35 + 0.65 * d);
      candle.intensity = 0.8 * (0.35 + 0.65 * d) * flicker(0);
      fire.intensity = 2.5 * (0.25 + 0.75 * d) * flicker(7) * flicker(2);
      fire.position.x = still ? 0 : Math.sin(t * 6.1) * 0.09;
      spot.intensity = 1.8 + (1 - d) * 1.1;
      spot.angle = mood.cone;
      const reach = Math.hypot(mood.x, mood.z);
      spot.target.position.set(mood.x, TABLE_Y + Math.max(0, reach - 0.6) * 0.45, mood.z);
      const swing = still ? 0 : Math.sin(t * 0.7) * Math.PI / 120;
      chandelier.rotation.set(Math.sin(t * 0.53) * (still ? 0 : 0.012), 0, swing);
      spot.position.x = mood.x * 0.35 + swing * 2;
      spot.position.z = 0.15 + mood.z * 0.25 + (1 - d) * 0.9;
      for (let i = 0; i < table.candles.length; i++) {
        const at = table.candles[i];
        dummy.position.set(at[0], at[1], at[2]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1.8 * flicker(i + 3), 1);
        dummy.updateMatrix();
        flames.setMatrixAt(i, dummy.matrix);
      }
      flames.instanceMatrix.needsUpdate = true;
      for (let i = 0; i < halos.length; i++) halos[i].material.opacity = (i === 3 ? 0.34 : 0.26) * flicker(i) * (i === 0 ? 1 : 0.3 + 0.7 * d);
      for (let i = 0; i < FLAMES; i++) {
        const heart = i >= OUTER, n = heart ? FLAMES - OUTER : OUTER, k = heart ? i - OUTER : i;
        const across = (k / (n - 1) - 0.5) * (heart ? 1.0 : 1.3), tall = 1.35 - Math.abs(across) * 0.9;
        const beat = still ? 0.8 : 0.55 + 0.45 * Math.abs(Math.sin(t * (3.1 + (i % 7) * 0.53) + i * 1.9));
        const high = beat * tall * (heart ? 0.8 : 1.15);
        dummy.position.set(across + (still ? 0 : Math.sin(t * 4 + i) * 0.025), 0.12 + high * 0.23, -3.0 + (heart ? 0.09 : (i % 3) * 0.035));
        dummy.scale.set(heart ? 0.65 : 1, high, 0.55);
        dummy.rotation.set(0, i, still ? 0 : Math.sin(t * 5 + i) * 0.14);
        dummy.updateMatrix();
        tongues.setMatrixAt(i, dummy.matrix);
      }
      tongues.instanceMatrix.needsUpdate = true;
      for (let i = 0; i < embers.length; i++) {
        const a = embers[i][0], c = embers[i][1], p = embers[i][2], k = (a + t * (0.22 + c * 0.25)) % 1;
        sparks.geometry.attributes.position.setXYZ(i, (c - 0.5) * 1.1 + Math.sin(k * 9 + p) * 0.09 * k,
          0.18 + k * 1.05, -2.96 + Math.cos(k * 7 + p) * 0.05 + k * 0.1);
      }
      sparks.geometry.attributes.position.needsUpdate = true;
      sparks.material.opacity = 0.9 * flicker(9);
      const tx = table.tray[0], ty = table.tray[1], tz = table.tray[2];
      for (let i = 0; i < 12; i++) {
        const k = (i / 12 + t * 0.14) % 1;
        wisps.geometry.attributes.position.setXYZ(i, tx - 0.03 + Math.sin(k * 8 + t * 0.9) * 0.05 * k, ty + k * 0.5, tz + 0.02);
      }
      wisps.geometry.attributes.position.needsUpdate = true;
      wicks.material.opacity = 0.75 * flicker(3);
      crown.material.opacity = (0.15 + 0.45 * d) * flicker(5);
      moonbeam.material.opacity = 0.16 * (0.4 + 0.6 * d);
      for (let i = 0; i < seeds.length; i++) {
        const x = seeds[i][0], y = seeds[i][1], z = seeds[i][2], p = seeds[i][3];
        dust[i * 3] = x + Math.sin(t * 0.17 + p) * 0.18;
        dust[i * 3 + 1] = y + Math.sin(t * 0.11 + p * 2) * 0.16;
        dust[i * 3 + 2] = z + Math.cos(t * 0.13 + p) * 0.18;
      }
      dustGeo.attributes.position.needsUpdate = true;
      for (const s of smoke) {
        const k = (s.userData.phase + t * 0.035) % 1;
        s.position.set(s.userData.x + Math.sin(k * 7 + s.userData.phase * 9) * 0.25, 0.9 + k * 1.6, s.userData.z);
        s.scale.setScalar(0.35 + k * 0.8);
        s.material.opacity = 0.065 * Math.sin(Math.PI * k);
      }
      view.px += ((still ? 0 : view.tx) - view.px) * Math.min(1, dt * 4);
      view.py += ((still ? 0 : view.ty) - view.py) * Math.min(1, dt * 4);
      view.sink += ((view.down ? 1 : 0) - view.sink) * Math.min(1, dt * 1.4);
      view.shake = Math.max(0, view.shake - dt);
      const turnRate = Math.min(1, dt * 9);
      view.yaw += (within(view.holdYaw - view.px * LOOK.passYaw, LOOK.yaw) - view.yaw) * turnRate;
      view.pitch += (within(view.holdPitch - view.py * LOOK.passPitch, LOOK.pitch) - view.pitch) * turnRate;
      aimEye();
      turn.copy(before).invert().premultiply(eye.quaternion);
      before.copy(eye.quaternion);
      const g = kit.easeInOut(view.glide);
      camera.position.set(0, lerp(1.95, view.seat.y, g), lerp(view.seat.z + 1.35, view.seat.z, g));
      camera.position.y -= view.sink * 0.14;
      if (view.shake > 0 && !still) {
        const a = view.shake * 0.12;
        camera.position.x += Math.sin(time * 90) * a;
        camera.position.y += Math.cos(time * 117) * a;
      }
      // While the room is hushed the camera leans in on whoever is under the light.
      const push = still ? 0 : 1 - mood.dim;
      const zoom = 1 + push * (view.portrait ? 0.04 : 0.085);
      if (camera.zoom !== zoom) { camera.zoom = zoom; camera.updateProjectionMatrix(); }
      camera.lookAt(view.aim.x + mood.x * 0.14 * push, view.aim.y - view.sink * 0.05, view.aim.z + mood.z * 0.12 * push);
      camera.rotateOnWorldAxis(VERTICAL, view.yaw);
      camera.rotateX(-view.pitch);
    }

    let glideJob = null;
    resize();
    return {
      THREE, kit, renderer, scene, camera, table, view, TABLE_Y, TABLE_R,
      update, resize, anchor, focus, puff, glows, soft,
      onLayout(fn) { layoutListeners.push(fn); fn(view.portrait); },
      setReducedMotion(v) { still = !!v; if (still) view.glide = 1; },
      isStill: () => still,
      pointer(x, y) { view.tx = x; view.ty = y; },
      turn,
      // + yaw is to your left, + pitch is down. The angle is held until recentred.
      turnHead(yaw, pitch) {
        view.holdYaw = within(view.holdYaw + yaw, LOOK.yaw);
        view.holdPitch = within(view.holdPitch + pitch, LOOK.pitch);
      },
      recenter() { view.holdYaw = view.holdPitch = 0; },
      glide() {
        if (still) { view.glide = 1; return; }
        if (glideJob) kit.cancel(glideJob);
        glideJob = tween(1.2, k => { view.glide = k; }, { ease: k => k });
      },
      shake(amount = 0.25) { view.shake = amount; },
      flash(position) {
        muzzle.position.copy(position);
        muzzle.intensity = 6;
        tween(0.13, k => { muzzle.intensity = 6 * (1 - k); }, { delay: 0.02, ease: k => k });
        burst.position.copy(position);
        burst.visible = true;
        tween(0.14, k => { burst.scale.setScalar(0.25 + k * 0.6); burst.material.opacity = 1 - k * k; },
          { ease: k => k, done: () => { burst.visible = false; } });
      },
      setEliminated(v) { view.down = !!v && !still; },
      render() { renderer.render(scene, camera); },
      seatPosition,
      setLayout(count) { seats = count; },
      // Compile every shader once, before the first frame.
      warm() { renderer.compile(scene, camera); },
      contactShadow,
      // Feed the real time between frames; gaps from a hidden tab are ignored.
      sample(ms) {
        if (!(ms > 0) || ms > 250) return;
        pace.sum += ms - ring[pace.at];
        ring[pace.at] = ms;
        pace.at = (pace.at + 1) % ring.length;
        if (pace.count < ring.length) pace.count++;
        pace.avg = pace.sum / pace.count;
        if (pace.cooldown > 0) { pace.cooldown--; return; }
        pace.slow = pace.count === ring.length && pace.avg > 19 ? pace.slow + 1 : 0;
        pace.fast = pace.avg < 12 ? pace.fast + 1 : 0;
        pace.steady = pace.avg < 17.5 ? pace.steady + 1 : 0;
        let next = pace.rung;
        if (pace.slow >= 1 && next < ladder.length - 1) next++;
        else if (next > 0 && pace.fast >= 60) next--;
        // A 60 Hz screen never reads under 12 ms, so calm spells earn retries too: after 3, 6 and 12 s.
        else if (next > 0 && pace.retries < 3 && pace.steady >= 180 << pace.retries) { next--; pace.retries++; }
        if (next === pace.rung) return;
        pace.rung = next;
        pace.slow = pace.fast = pace.steady = 0;
        pace.cooldown = 30;
        ring.fill(0);
        pace.sum = pace.at = pace.count = 0;
        renderer.setPixelRatio(ladder[next]);
        renderer.setSize(globalThis.innerWidth || 1280, globalThis.innerHeight || 720, false);
      },
      perf: () => ({ fps: pace.avg ? Math.round(10000 / pace.avg) / 10 : 0, frameMs: Math.round(pace.avg * 100) / 100,
        dpr: renderer.getPixelRatio(), calls: renderer.info.render.calls, tris: renderer.info.render.triangles }),
      calls: () => renderer.info.render.calls,
      dispose() {
        scene.traverse(o => {
          o.geometry?.dispose();
          for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.dispose(); }
        });
        renderer.dispose();
        renderer.forceContextLoss?.();
      },
    };
  }

  globalThis.TavernScene = Object.freeze({ create, TABLE_Y, TABLE_R });
})();
