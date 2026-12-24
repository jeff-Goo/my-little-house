/* HAPPY RACE · the 3D world: three tracks, karts, effects and the chase camera. Track meshes are built in
   slices; nothing in sync() allocates. Textures are tiny DataTextures, so it also builds without a canvas. */
(() => {
  'use strict';
  const TAU = Math.PI * 2, MAX_KARTS = 6;
  const SPARKS = 420, DUST = 160, SKIDS = 512, CONFETTI = 160;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const hash = (i, k = 0) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };

  function create(THREE) {
    const Karts = globalThis.CircuitKarts, Core = globalThis.CircuitCore, HALF = Core.HALF, WALL = Core.WALL, CURB = Core.CURB, N = Core.N;
    const { wrap } = Core;
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(62, 16 / 9, .3, 1500);
    const hemi = new THREE.HemisphereLight(0xffffff, 0x666666, .85), sun = new THREE.DirectionalLight(0xffffff, .65);
    scene.add(hemi, sun);
    const world = new THREE.Group(), actors = new THREE.Group();
    scene.add(world, actors);

    // Scratch objects reused every frame.
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P = new THREE.Vector3(), S = new THREE.Vector3();
    const C = new THREE.Color(), C2 = new THREE.Color();
    function place(mesh, i, x, y, z, rx, ry, rz, sx, sy = sx, sz = sx) {
      mesh.setMatrixAt(i, M.compose(P.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), S.set(sx, sy, sz)));
    }
    const vertexMaterial = (Type, extra) => new Type({ vertexColors: true, ...extra });
    function dataTexture(w, h, pixel) {
      const data = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const [r, g, b, a = 255] = pixel(x, y), i = (y * w + x) * 4;
        data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
      }
      const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
      return t;
    }
    const chevrons = dataTexture(32, 32, (x, y) => (y + Math.abs(x - 15.5) | 0) % 16 < 7 ? [255, 244, 170] : [255, 132, 24]);
    const falls = dataTexture(32, 64, (x, y) => {
      const v = hash(x, 3) * 64, streak = ((y + v) % 64) / 64;
      return [170 + streak * 85, 215 + streak * 40, 255, 150 + streak * 90];
    });

    // Office windows by night: eight by eight, some lit; and a soft round shadow.
    const windows = dataTexture(64, 64, (x, y) => {
      const u = x % 8, v = y % 8, k = hash((x >> 3) + 3, (y >> 3) + 11);
      if (u < 2 || v < 3) return [26, 24, 58];
      return k < .38 ? [40, 38, 86] : k < .7 ? [255, 224, 150] : k < .88 ? [120, 220, 255] : [255, 150, 220];
    });
    windows.magFilter = THREE.NearestFilter; windows.generateMipmaps = true; windows.minFilter = THREE.LinearMipmapLinearFilter;
    const blob = dataTexture(32, 32, (x, y) => [0, 0, 0, Math.round(255 * clamp(1.15 - Math.hypot(x - 15.5, y - 15.5) / 13.5, 0, 1))]);
    const dot = dataTexture(16, 16, (x, y) => { const r = Math.hypot(x - 7.5, y - 7.5) / 7.5; return [255, 255, 255, Math.round(255 * clamp((1 - r) * 2.6, 0, 1))]; });
    blob.wrapS = blob.wrapT = THREE.ClampToEdgeWrapping;

    // ------------------------------------------------ pooled actors (built once)
    function instanced(geometry, material, count) {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      for (let i = 0; i < count; i++) place(mesh, i, 0, -999, 0, 0, 0, 0, 0);
      actors.add(mesh);
      return mesh;
    }
    const shadows = instanced(new THREE.PlaneGeometry(3.2, 5.2).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: blob, transparent: true, opacity: .62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }), MAX_KARTS);
    const flames = instanced(new THREE.ConeGeometry(.16, 1, 8, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -.5),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false }), MAX_KARTS * 2);
    for (let i = 0; i < MAX_KARTS * 2; i++) flames.setColorAt(i, C.set(0xffffff));
    const cores = instanced(new THREE.ConeGeometry(.085, 1, 6, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -.5),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .95, blending: THREE.AdditiveBlending, depthWrite: false }), MAX_KARTS * 2);
    // Drift jets: a fan of light at each rear wheel, coloured by the charge.
    const jets = instanced(new THREE.ConeGeometry(.3, 1, 5, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -.5),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .8, depthWrite: false, side: THREE.DoubleSide }), MAX_KARTS * 2);
    for (let i = 0; i < MAX_KARTS * 2; i++) jets.setColorAt(i, C.set(0xffffff));
    // Speed lines: thin streaks round the edge of the view, only while boosting.
    const streaks = new THREE.BufferGeometry(), streakPos = [];
    for (let i = 0; i < 46; i++) {
      const a = (i + hash(i, 1) * .8) / 46 * TAU, r0 = 1.15 + hash(i, 2) * .5, w = .006 + hash(i, 3) * .014, sn = Math.sin(a), cs = Math.cos(a);
      streakPos.push(sn * r0 * 1.55, cs * r0, -2, (sn * 3.4 + cs * w * 3) * 1.55, cs * 3.4 - sn * w * 3, -2, (sn * 3.4 - cs * w * 3) * 1.55, cs * 3.4 + sn * w * 3, -2);
    }
    streaks.setAttribute('position', new THREE.Float32BufferAttribute(streakPos, 3));
    const lines = new THREE.Mesh(streaks, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false, side: THREE.DoubleSide }));
    lines.frustumCulled = false; lines.renderOrder = 9; lines.visible = false;
    camera.add(lines);
    scene.add(camera);
    const shields = instanced(new THREE.IcosahedronGeometry(2.3, 2),
      new THREE.MeshBasicMaterial({ color: 0x55d8ff, transparent: true, opacity: .26, blending: THREE.AdditiveBlending, depthWrite: false }), MAX_KARTS);
    const bananaGeometry = Karts.bin(THREE)
      .add(new THREE.TorusGeometry(.55, .2, 7, 14, Math.PI * 1.15), '#ffd83a', [0, .7, 0], [0, 0, Math.PI * .92])
      .add(new THREE.ConeGeometry(.13, .3, 6), '#6b4a20', [.54, .92, 0], [0, 0, -.5]).geometry();
    const bananas = instanced(bananaGeometry, vertexMaterial(THREE.MeshLambertMaterial), 12);
    const rocketBin = Karts.bin(THREE)
      .add(new THREE.CylinderGeometry(.26, .26, 1.3, 12), '#f4f6fb', [0, 0, 0], [Math.PI / 2, 0, 0])
      .add(new THREE.ConeGeometry(.26, .55, 12), '#ff4438', [0, 0, .92], [Math.PI / 2, 0, 0])
      .add(new THREE.ConeGeometry(.2, .9, 8), '#ffc23d', [0, 0, -1.1], [-Math.PI / 2, 0, 0]);
    for (let i = 0; i < 4; i++) rocketBin.add(new THREE.BoxGeometry(.05, .4, .4), '#ff4438',
      [Math.sin(i * Math.PI / 2) * .3, Math.cos(i * Math.PI / 2) * .3, -.45], [0, 0, -i * Math.PI / 2]);
    const rockets = instanced(rocketBin.geometry(), vertexMaterial(THREE.MeshBasicMaterial), MAX_KARTS);
    const confetti = instanced(new THREE.PlaneGeometry(.2, .3), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), CONFETTI);
    for (let i = 0; i < CONFETTI; i++) confetti.setColorAt(i, C.setHSL(hash(i, 9), .9, .62));
    const confettiData = new Float32Array(CONFETTI * 7);   // x y z vx vy vz life

    function points(count, size, extra) {
      const geometry = new THREE.BufferGeometry();
      const pos = new Float32Array(count * 3).fill(-999), col = new Float32Array(count * 3);
      geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      geometry.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
      const mesh = new THREE.Points(geometry, new THREE.PointsMaterial({ size, vertexColors: true, transparent: true, depthWrite: false, ...extra }));
      mesh.frustumCulled = false;
      actors.add(mesh);
      return { mesh, pos, col, vel: new Float32Array(count * 3), life: new Float32Array(count), next: 0, count };
    }
    // Round, solid-coloured sparks: added light would wash cyan, gold and magenta out to white on a sunny road.
    const sparks = points(SPARKS, .28, { map: dot, alphaTest: .05 }), dust = points(DUST, 1.1, { map: dot, opacity: .5 });
    function spawn(pool, x, y, z, vx, vy, vz, life, color) {
      const i = pool.next, j = i * 3;
      pool.next = (i + 1) % pool.count;
      pool.pos[j] = x; pool.pos[j + 1] = y; pool.pos[j + 2] = z;
      pool.vel[j] = vx; pool.vel[j + 1] = vy; pool.vel[j + 2] = vz;
      pool.col[j] = color.r; pool.col[j + 1] = color.g; pool.col[j + 2] = color.b;
      pool.life[i] = life;
    }
    function drift(pool, dt, gravity) {
      for (let i = 0; i < pool.count; i++) {
        if (pool.life[i] <= 0) continue;
        const j = i * 3;
        if ((pool.life[i] -= dt) <= 0) { pool.pos[j + 1] = -999; continue; }
        pool.vel[j + 1] -= gravity * dt;
        pool.pos[j] += pool.vel[j] * dt; pool.pos[j + 1] += pool.vel[j + 1] * dt; pool.pos[j + 2] += pool.vel[j + 2] * dt;
      }
      pool.mesh.geometry.attributes.position.needsUpdate = true;
      pool.mesh.geometry.attributes.color.needsUpdate = true;
    }

    // Skid marks: a ring of 512 quads, the oldest reused.
    const skidGeometry = new THREE.BufferGeometry(), skidPos = new Float32Array(SKIDS * 12).fill(-999), skidIndex = new Uint16Array(SKIDS * 6);
    for (let i = 0; i < SKIDS; i++) skidIndex.set([0, 1, 2, 2, 1, 3].map(v => v + i * 4), i * 6);
    skidGeometry.setAttribute('position', new THREE.BufferAttribute(skidPos, 3).setUsage(THREE.DynamicDrawUsage));
    skidGeometry.setIndex(new THREE.BufferAttribute(skidIndex, 1));
    const skids = new THREE.Mesh(skidGeometry, new THREE.MeshBasicMaterial({ color: 0x0b0910, transparent: true, opacity: .38,
      depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }));
    skids.frustumCulled = false;
    actors.add(skids);
    let skidNext = 0;
    const skidLast = new Float32Array(MAX_KARTS * 2 * 4);  // x y z live, per rear wheel
    function skid(slot, x, y, z, on) {
      const j = slot * 4;
      if (on && skidLast[j + 3]) {
        const dx = x - skidLast[j], dz = z - skidLast[j + 2], len = Math.hypot(dx, dz);
        if (len < .25) return;
        if (len < 4) {
          const wx = -dz / len * .16, wz = dx / len * .16, o = skidNext * 12;
          skidPos[o] = skidLast[j] + wx; skidPos[o + 1] = skidLast[j + 1]; skidPos[o + 2] = skidLast[j + 2] + wz;
          skidPos[o + 3] = skidLast[j] - wx; skidPos[o + 4] = skidLast[j + 1]; skidPos[o + 5] = skidLast[j + 2] - wz;
          skidPos[o + 6] = x + wx; skidPos[o + 7] = y; skidPos[o + 8] = z + wz;
          skidPos[o + 9] = x - wx; skidPos[o + 10] = y; skidPos[o + 11] = z - wz;
          skidNext = (skidNext + 1) % SKIDS;
          skidGeometry.attributes.position.needsUpdate = true;
        }
      }
      skidLast[j] = x; skidLast[j + 1] = y; skidLast[j + 2] = z; skidLast[j + 3] = on ? 1 : 0;
    }

    // ------------------------------------------------ world (per track)
    let track = null, boxCrystals = null, boxMarks = null, pads = null, sky = null, drum = null, foam = null, mist = null, floats = null;
    const beams = [];
    function clearWorld() {
      for (const child of [...world.children]) {
        world.remove(child);
        child.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
      }
      boxCrystals = boxMarks = pads = sky = drum = foam = mist = floats = null;
      beams.length = 0;
    }
    const at = (n, side, lift = 0) => [n.x + n.rx * side, n.y - n.bank * clamp(side, -HALF, HALF) + lift, n.z + n.rz * side];
    const inZone = (T, kind, i) => T.zones.some(z => z.kind === kind && (z.from <= z.to ? i >= z.from && i <= z.to : i >= z.from || i <= z.to));
    // Squared distance to the nearest road node, and which one.
    const found = { d2: 0, i: 0 };
    function nearRoad(T, x, z) {
      let d2 = Infinity, at = 0;
      for (let i = 0; i < N; i += 2) { const n = T.nodes[i], d = (n.x - x) ** 2 + (n.z - z) ** 2; if (d < d2) { d2 = d; at = i; } }
      found.d2 = d2; found.i = at;
      return found;
    }
    const clearOfRoad = (T, x, z, margin) => nearRoad(T, x, z).d2 >= margin * margin;
    const staticMesh = (geometry, material) => { const m = new THREE.Mesh(geometry, material); world.add(m); return m; };

    // Flags, crowds and palm leaves move in the vertex shader: `sway` is how far, `time` is shared.
    const time = { value: 0 };
    function lively(Type, extra) {
      const material = vertexMaterial(Type, { side: THREE.DoubleSide, ...extra });
      material.onBeforeCompile = shader => {
        shader.uniforms.uTime = time;
        shader.vertexShader = 'attribute float sway;\nuniform float uTime;\n' + shader.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\ntransformed.y += sin(uTime * 4.2 + position.x * .9 + position.z * 1.3) * sway;\n'
          + 'transformed.x += sin(uTime * 2.1 + position.z * .6) * sway * .6;');
      };
      return material;
    }
    // Capital letters, five by five.
    const FONT = { H: '1000110001111111000110001', A: '0111010001111111000110001', P: '1111010001111101000010000', Y: '1000101010001000010000100',
      R: '1111010001111101001010001', C: '0111110000100001000001111', E: '1111110000111101000011111', G: '0111110000101111000101110', O: '0111010001100011000101110', ' ': '0' };
    /* Words that read left to right for the driver coming towards them. `side` is the middle of the word, in metres
       to the left of the road; the letters grow towards the right. */
    function write(into, text, n, side, up, size, color, back = .5) {
      const width = text.length * 6 - 1, sn = Math.sin(n.h), cs = Math.cos(n.h);
      for (let l = 0; l < text.length; l++) for (let p = 0; p < 25; p++) if (FONT[text[l]][p] === '1') {
        const a = side + (width / 2 - l * 6 - p % 5) * size, y = n.y + up + (4 - Math.floor(p / 5)) * size, g = size * .94;
        const P = (s, v) => [n.x + n.rx * s - sn * back, v, n.z + n.rz * s - cs * back];
        into.quad(P(a, y), P(a - g, y), P(a - g, y + g), P(a, y + g), Array.isArray(color) ? color[l % color.length] : color);
      }
    }
    const tint = (a, b, t) => '#' + C.set(a).lerp(C2.set(b), t).getHexString();
    // Smooth noise, 0..1.
    function noise(x, z) {
      const i = Math.floor(x), k = Math.floor(z), u = x - i, v = z - k, f = u * u * (3 - 2 * u), g = v * v * (3 - 2 * v);
      const q = (a, b) => hash(a * 13 + b * 71, 5);
      return (q(i, k) * (1 - f) + q(i + 1, k) * f) * (1 - g) + (q(i, k + 1) * (1 - f) + q(i + 1, k + 1) * f) * g;
    }

    /* A generator: yields [progress, label] between slices small enough to share a frame with the lobby. Everything
       beside the road keeps PROPS metres from the centre line or passes 5.5 m overhead; the circuit test measures it. */
    function* build(T) {
      clearWorld();
      track = T;
      const theme = T.theme, id = T.id, night = theme.night, coast = id === 'coast', alps = id === 'alps', nodes = T.nodes;
      const base = alps ? -4 : -5, OUT = WALL + .5, SHELF = 12.6;
      let land = Karts.bin(THREE), glow = Karts.bin(THREE), alive = Karts.bin(THREE);
      alive.sway = 0;
      // Merge in blocks: small uploads, and blocks behind the camera are skipped.
      function* flush(force) {
        if (land.count() && (force || land.count() > 14000)) { const g = land.geometry(); land = Karts.bin(THREE); yield; staticMesh(g, vertexMaterial(THREE.MeshLambertMaterial, { side: THREE.DoubleSide })); yield; }
        if (glow.count() && (force || glow.count() > 11000)) { const g = glow.geometry(); glow = Karts.bin(THREE); yield; staticMesh(g, vertexMaterial(THREE.MeshBasicMaterial, { side: THREE.DoubleSide })); yield; }
        if (alive.count() && (force || alive.count() > 11000)) {
          const g = alive.geometry(); alive = Karts.bin(THREE); alive.sway = 0; yield; staticMesh(g, lively(THREE.MeshLambertMaterial)); yield;
        }
      }
      const step = function* (progress, label) { for (const _ of flush(false)) yield [progress, label]; yield [progress, label]; };
      const boxed = (into, n, side, up, w, h, d, color, along = 0) => {
        const p = at(n, side, up);
        into.add(new THREE.BoxGeometry(w, h, d), color, [p[0] + Math.sin(n.h) * along, p[1], p[2] + Math.cos(n.h) * along], [0, n.h, 0]);
      };
      const bar = (into, p, q, r, color) => {
        const dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2], len = Math.hypot(dx, dy, dz);
        into.add(new THREE.BoxGeometry(r, r, len).rotateX(-Math.asin(dy / len)).rotateY(Math.atan2(dx, dz)), color, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]);
      };
      const isOpen = i => night || inZone(T, 'viaduct', i) || inZone(T, 'bridge', i) || inZone(T, 'cove', i) || inZone(T, 'canyon', i);
      const open = Array.from({ length: N }, (_, i) => isOpen(i)), tunnel = Array.from({ length: N }, (_, i) => inZone(T, 'tunnel', i));

      scene.fog = new THREE.Fog(theme.fog, theme.fogNear, theme.fogFar);
      hemi.color.set(night ? '#8f86e0' : tint(theme.sky[1], '#ffffff', .45)); hemi.groundColor.set(theme.ambient); hemi.intensity = night ? .85 : .84;
      sun.color.set(theme.sun); sun.intensity = night ? .45 : .56;
      sun.position.set(theme.sunDir[0], theme.sunDir[1], theme.sunDir[2]).multiplyScalar(100);
      yield [.02, '调色天空'];

      // ---- sky: a three-stop dome, sun with a halo (or moon and stars), and drifting clouds
      const dome = new THREE.SphereGeometry(900, 24, 16), count = dome.attributes.position.count, shade = new Float32Array(count * 3);
      const low = new THREE.Color(theme.sky[2]), mid = new THREE.Color(theme.sky[1]), high = new THREE.Color(theme.sky[0]);
      for (let i = 0; i < count; i++) {
        const t = clamp(dome.attributes.position.getY(i) / 900, 0, 1);
        if (t < .2) C.copy(low).lerp(mid, t / .2); else C.copy(mid).lerp(high, clamp((t - .2) / .5, 0, 1));
        shade.set([C.r, C.g, C.b], i * 3);
      }
      dome.setAttribute('color', new THREE.BufferAttribute(shade, 3));
      sky = new THREE.Group();
      const shell = new THREE.Mesh(dome, vertexMaterial(THREE.MeshBasicMaterial, { side: THREE.BackSide, fog: false, depthWrite: false }));
      shell.renderOrder = -3;
      sky.add(shell);
      const toSun = new THREE.Vector3(theme.sunDir[0], night ? .35 : theme.sunDir[1] * .5, theme.sunDir[2]).normalize();
      for (const [r, opacity] of night ? [[24, 1], [60, .12]] : [[46, 1], [90, .3], [170, .16]]) {
        const disc = new THREE.Mesh(new THREE.CircleGeometry(r, 32), new THREE.MeshBasicMaterial({ color: opacity === 1 ? theme.sun : '#ffffff', fog: false, depthWrite: false, transparent: true, opacity }));
        disc.position.copy(toSun).multiplyScalar(870 - r * .1);
        disc.lookAt(0, 0, 0); disc.renderOrder = opacity === 1 ? -1 : -2;
        sky.add(disc);
      }
      world.add(sky);
      const puffs = Karts.bin(THREE);
      yield [.03, '调色天空'];
      if (night) for (let k = 0; k < 90; k++) {
        const a = hash(k, 1) * TAU, e = .25 + hash(k, 2) * 1.1, r = 800, s = 1.2 + hash(k, 3) * 1.8;
        puffs.add(new THREE.TetrahedronGeometry(s), '#ffffff', [Math.sin(a) * Math.cos(e) * r, Math.sin(e) * r, Math.cos(a) * Math.cos(e) * r]);
      } else for (let k = 0; k < 17; k++) {
        const a = k / 17 * TAU + hash(k, 1) * .3, r = 620 + hash(k, 2) * 160, y = 110 + hash(k, 3) * 190, w = 30 + hash(k, 4) * 34;
        for (let b = 0; b < 5; b++) {
          const o = (b - 2) * w * .55, h = w * (.5 - Math.abs(b - 2) * .1);
          puffs.add(new THREE.IcosahedronGeometry(1, 1), tint('#ffffff', theme.sky[2], .15 + .12 * (b & 1)), [Math.sin(a) * r + Math.cos(a) * o, y + h * .3, Math.cos(a) * r - Math.sin(a) * o], [0, k, 0], [w * .52, h * .62, w * .4]);
        }
        if (k % 4 === 3) yield [.04, '调色天空'];
      }
      const clouds = new THREE.Mesh(puffs.geometry(), vertexMaterial(THREE.MeshBasicMaterial, { fog: false, depthWrite: false }));
      clouds.renderOrder = -1;
      sky.add(clouds);
      yield [.05, '调色天空'];

      // ---- the land: a grid that keeps under the road and falls away from it
      const b = T.bounds, CELL = 6, MARGIN = 96, x0 = b.minX - MARGIN, z0 = b.minZ - MARGIN;
      const cols = Math.ceil((b.maxX - b.minX + MARGIN * 2) / CELL), rows = Math.ceil((b.maxZ - b.minZ + MARGIN * 2) / CELL);
      const heights = night ? null : new Float32Array((cols + 1) * (rows + 1));
      const NEAR = 21.4;                                  // a cell this close to the road could reach under it
      if (heights) for (let r = 0; r <= rows; r++) {
        for (let c = 0; c <= cols; c++) {
          if (c === cols >> 1) yield [.05 + .15 * r / rows, '塑造地形'];
          const x = x0 + c * CELL, z = z0 + r * CELL;
          let weight = 0, sum = 0, d2 = Infinity, cap = Infinity, cave = Infinity, i = 0;
          for (let k = 0; k < N; k += 2) {
            const n = nodes[k], q = (n.x - x) ** 2 + (n.z - z) ** 2, w = 1 / ((q + 40) * (q + 40));
            weight += w; sum += w * (open[k] ? base - 5 : n.y);
            if (q < d2) { d2 = q; i = k; }
            if (tunnel[k]) cave = Math.min(cave, q);
            if (q < NEAR * NEAR) cap = Math.min(cap, open[k] ? Math.min(n.y - 5, base - 1) : n.y - .8 - Math.abs(n.bank) * HALF);
          }
          const d = Math.sqrt(d2), road = sum / weight, n1 = noise(x / 34, z / 34), n2 = noise(x / 13 + 9, z / 13);
          let h;
          if (coast) {
            const fall = clamp((d - NEAR) / (9 + n1 * 34), 0, 1), top = road - .7 + (n1 - .4) * clamp(d - NEAR, 0, 16) * .5;
            h = top + (base - 5 - top) * fall * fall * (3 - 2 * fall);
            const shelf = Math.floor(h / 2.6) * 2.6, edge = clamp((h - shelf) / 2.6 * 2.2 - .9, 0, 1);
            if (h > base + 1 && d > NEAR + 2) h = shelf + edge * 2.6;      // sandstone terraces
          } else {
            const fall = clamp((d - NEAR) / 74, 0, 1);
            h = road - .7 + (base + 2 - road) * fall * fall * (3 - 2 * fall) + (n1 - .38) * clamp(d - NEAR, 0, 46) * .42 + (n2 - .5) * clamp(d - NEAR, 0, 10) * .3;
            const rim = Math.min(c, r, cols - c, rows - r);
            if (rim < 5) h += (base - h) * (1 - rim / 5);
          }
          if (cave < 46 * 46) { const t = clamp((46 - Math.sqrt(cave)) / 22, 0, 1); h = Math.max(h, nodes[i].y + (coast ? 9.5 : 11) * t - 1); }
          heights[r * (cols + 1) + c] = Math.min(h, cap);
        }
        yield [.05 + .15 * r / rows, '塑造地形'];
      }
      const heightAt = (c, r) => heights[r * (cols + 1) + c];
      function groundY(x, z) {
        if (!heights) return base;
        const u = clamp((x - x0) / CELL, 0, cols - .001), v = clamp((z - z0) / CELL, 0, rows - .001), c = Math.floor(u), r = Math.floor(v), f = u - c, g = v - r;
        const a = heightAt(c, r), e = heightAt(c + 1, r + 1);
        return f > g ? a + (heightAt(c + 1, r) - a) * f + (e - heightAt(c + 1, r)) * g : a + (heightAt(c, r + 1) - a) * g + (e - heightAt(c, r + 1)) * f;
      }
      if (heights) {
        const surf = coast ? Karts.bin(THREE) : null;     // the foam line, where the land meets the sea
        const paintOf = (y, steep, x, z) => {
          const speck = hash(Math.round(x * 3), Math.round(z * 3)) * .1;
          if (coast) {
            if (y < base + .1) return tint('#ffe9b4', '#12889c', clamp((base - y) / 5, 0, 1));           // shallows over white sand
            if (y < base + 1.3) return tint('#ffe6ad', '#f7d795', speck * 6);
            if (steep > 1.05) return tint(['#d98a56', '#e8a469', '#c97a4d'][Math.floor(y / 1.3 + 40) % 3], '#ffffff', speck);
            return tint(noise(x / 17, z / 17) > .52 ? '#8fc25a' : '#ecc988', '#ffffff', speck);
          }
          if (steep > 1.15) return tint('#8b8d9b', '#5e6172', speck * 5);
          if (y > 32 + noise(x / 9, z / 9) * 8) return tint('#ffffff', '#dcecff', speck * 5);
          return tint(noise(x / 24 + 4, z / 24) > .55 ? '#6cb648' : '#85c955', y > 20 ? '#a8cf6a' : '#5aa540', clamp(speck * 5, 0, 1));
        };
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const p = [[c, r], [c + 1, r], [c + 1, r + 1], [c, r + 1]].map(([i, k]) => [x0 + i * CELL, heightAt(i, k), z0 + k * CELL]);
            if (coast && Math.max(p[0][1], p[1][1], p[2][1], p[3][1]) < base - 4.9) continue;
            for (const [a, q, e] of [[p[0], p[1], p[2]], [p[0], p[2], p[3]]]) {
              const y = (a[1] + q[1] + e[1]) / 3, steep = (Math.max(a[1], q[1], e[1]) - Math.min(a[1], q[1], e[1])) / CELL;
              land.tri(a, e, q, paintOf(y, steep, (a[0] + q[0] + e[0]) / 3, (a[2] + q[2] + e[2]) / 3));
              if (!surf) continue;
              const cut = [];
              for (const [s, t] of [[a, q], [q, e], [e, a]]) if (s[1] > base !== t[1] > base) {
                const f = (base - s[1]) / (t[1] - s[1]);
                cut.push([s[0] + (t[0] - s[0]) * f, s[2] + (t[2] - s[2]) * f]);
              }
              if (cut.length < 2) continue;
              const wet = [a, q, e].reduce((m, v) => v[1] < m[1] ? v : m), dx = cut[1][0] - cut[0][0], dz = cut[1][1] - cut[0][1], len = Math.hypot(dx, dz) || 1;
              let ox = -dz / len, oz = dx / len;
              if (ox * (wet[0] - cut[0][0]) + oz * (wet[2] - cut[0][1]) < 0) { ox = -ox; oz = -oz; }
              const line = (k, f, up) => [cut[k][0] + ox * f, base + up, cut[k][1] + oz * f];
              surf.blend(line(0, -.7, .14), line(1, -.7, .14), line(1, 1.7, .12), line(0, 1.7, .12), '#ffffff', '#c8fbf4');
              surf.quad(line(0, 3.4, .1), line(1, 3.4, .1), line(1, 4.1, .1), line(0, 4.1, .1), '#dffcf6');
            }
          }
          if (r % 2) yield* step(.2 + .13 * r / rows, '塑造地形');
        }
        if (surf) {
          foam = staticMesh(surf.geometry(), vertexMaterial(THREE.MeshBasicMaterial, { transparent: true, opacity: .85, depthWrite: false, side: THREE.DoubleSide }));
          foam.renderOrder = 1;
          yield [.33, '铺开海浪'];
        }
      }
      const floor = staticMesh(new THREE.PlaneGeometry(2600, 2600).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: coast ? '#0f7f9a' : night ? '#121026' : theme.ground }));
      floor.position.y = coast ? base - 4.95 : base - .06;
      if (coast) {
        const sea = staticMesh(new THREE.PlaneGeometry(2600, 2600).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: theme.sea, transparent: true, opacity: .74, depthWrite: false }));
        sea.position.y = base;
        // The sun's path across the water.
        for (let k = 0; k < 150; k++) {
          const far = 150 + hash(k, 1) * 520, off = (hash(k, 2) - .5) * far * .28, l = Math.hypot(theme.sunDir[0], theme.sunDir[2]), ux = theme.sunDir[0] / l, uz = theme.sunDir[2] / l;
          const x = 95 + ux * far + uz * off, z = 45 + uz * far - ux * off, w = 2 + hash(k, 3) * 7;
          if (!clearOfRoad(T, x, z, 60)) continue;
          glow.quad([x - uz * w, base + .2, z + ux * w], [x + uz * w, base + .2, z - ux * w], [x + uz * w + ux, base + .2, z - ux * w + uz], [x - uz * w + ux, base + .2, z + ux * w + uz], '#fff4cc');
        }
      }
      yield [.35, '铺设路面'];

      // ---- the road, its curbs and the guardrail
      const neonA = theme.curbA, neonB = theme.curbB;
      for (let i = 0; i < N; i++) {
        const a = nodes[i], q = nodes[(i + 1) % N];
        const strip = (l, r, color, lift, into = land) => into.quad(at(a, l, lift), at(q, l, lift), at(q, r, lift), at(a, r, lift), color);
        const fade = (l, r, near, far, lift, into = land) => into.blend(at(a, l, lift), at(q, l, lift), at(q, r, lift), at(a, r, lift), near, far);
        const road = i % 6 < 3 ? theme.road : theme.roadAlt, wood = alps && open[i], plank = i % 2 ? '#a8713f' : '#96622f';
        for (const s of [-1, 1]) {
          const own = s < 0 ? neonA : neonB;
          // Wet asphalt mirrors the edge lights; dry asphalt only darkens towards the curb.
          fade(s * HALF, s * 4.6, night ? tint(road, own, .42) : tint(road, '#2b2731', .22), road, 0);
          fade(s * 4.6, 0, road, night ? tint(road, '#5b57c8', .1) : tint(road, '#ffffff', .05), 0);
          strip(s * (HALF - .52), s * (HALF - .34), '#fffaf0', .02, night ? glow : land);
          const curb = i % 2 ? theme.curbA : theme.curbB;
          land.quad(at(a, s * HALF, .02), at(q, s * HALF, .02), at(q, s * CURB, .1), at(a, s * CURB, .1), night ? '#2c2a4a' : curb);
          if (night) glow.quad(at(a, s * (HALF + .14), .05), at(q, s * (HALF + .14), .05), at(q, s * (CURB - .14), .11), at(a, s * (CURB - .14), .11), i % 2 ? own : tint(own, '#ffffff', .55));
          land.quad(at(a, s * CURB, .1), at(q, s * CURB, .1), at(q, s * WALL, .04), at(a, s * WALL, .04), night ? '#15142a' : wood ? '#7b5230' : '#8d8790');
          // The rail is one solid, continuous parapet; its inner face stands at WALL.
          const face = (y0, y1, color, into = land) => into.quad(at(a, s * WALL, y0), at(q, s * WALL, y0), at(q, s * WALL, y1), at(a, s * WALL, y1), color);
          const stripe = i % 4 < 2;
          if (night) {
            face(0, .5, '#25234a'); face(.5, .78, own, glow); face(.78, 1.05, '#2f2c5c');
            land.quad(at(a, s * OUT, 1.05), at(q, s * OUT, 1.05), at(q, s * OUT, -.1), at(a, s * OUT, -.1), '#25234a');
          } else if (alps) {
            face(0, .42, plank); face(.46, .78, i % 2 ? '#b97e48' : '#a86f3b'); face(.42, .46, '#5b3a20'); face(.78, 1.05, stripe ? '#ffffff' : '#e8492f');
            land.quad(at(a, s * OUT, 1.05), at(q, s * OUT, 1.05), at(q, s * OUT, -.1), at(a, s * OUT, -.1), plank);
          } else {
            face(0, .66, theme.rail); face(.66, 1.05, stripe ? '#e63b35' : '#ffffff');
            land.quad(at(a, s * OUT, 1.05), at(q, s * OUT, 1.05), at(q, s * OUT, -.1), at(a, s * OUT, -.1), '#e9d3ae');
          }
          land.quad(at(a, s * WALL, 1.05), at(q, s * WALL, 1.05), at(q, s * OUT, 1.05), at(a, s * OUT, 1.05), night ? '#3a3670' : alps ? '#c98d55' : '#fffaf0');
          // A shelf beyond it, then a skirt down into the land or the edge of the deck.
          strip(s * OUT, s * SHELF, night ? '#1a1836' : wood ? plank : alps ? (i % 8 < 4 ? '#7cc152' : '#73b74b') : open[i] ? '#d8b98c' : i % 8 < 4 ? '#efd09a' : '#e8c68c', -.02);
          land.quad(at(a, s * SHELF, -.02), at(q, s * SHELF, -.02), at(q, s * (SHELF + (open[i] ? 0 : .5)), open[i] ? -1.3 : -3.2), at(a, s * (SHELF + (open[i] ? 0 : .5)), open[i] ? -1.3 : -3.2),
            night ? '#221f45' : open[i] ? (alps ? '#6d4626' : '#d8443c') : alps ? '#6f7a5a' : '#d08a5a');
          if (night) glow.quad(at(a, s * (SHELF + .04), -.4), at(q, s * (SHELF + .04), -.4), at(q, s * (SHELF + .04), -.75), at(a, s * (SHELF + .04), -.75), i % 12 < 6 ? '#7c5cff' : own);
        }
        if (i % 8 < 3) strip(-.14, .14, '#ffe9b0', .025, night ? glow : land);
        if (i < 2) for (let c = -8; c < 8; c += 1.6) strip(c, c + 1.6, (Math.round(c / 1.6) + i) & 1 ? '#15131a' : '#ffffff', .04);
        if (open[i]) {
          land.quad(at(a, -SHELF, -1.3), at(a, SHELF, -1.3), at(q, SHELF, -1.3), at(q, -SHELF, -1.3), night ? '#1b1938' : alps ? '#5b3a20' : '#c9b08c');
          // Legs, but never onto a road that passes underneath.
          if (i % (alps ? 7 : 9) === 0 && a.y - base > 2 && !inZone(T, 'bridge', i)) for (const s of [-1, 1]) {
            const p = at(a, s * 9.4, 0), foot = alps ? groundY(p[0], p[2]) - 1 : base - 5, top = a.y - 1.4 - Math.abs(a.bank) * HALF;
            if (top - foot < 1 || nodes.some(n => a.y - n.y > 5 && (n.x - p[0]) ** 2 + (n.z - p[2]) ** 2 < 280)) continue;
            if (alps) {
              const splay = at(a, s * 11.5, 0);
              bar(land, [splay[0], foot, splay[2]], [p[0], top, p[2]], .9, '#8a5a30');
              for (let y = foot + 4; y < top - 3; y += 6) { const o = at(a, -s * 9.4, 0); bar(land, [p[0], y, p[2]], [o[0], Math.min(top, y + 6), o[2]], .35, '#a8713f'); }
            } else boxed(land, a, s * 9.4, (foot + top) / 2 - a.y + a.bank * clamp(s * 9.4, -HALF, HALF), 1.7, top - foot, 1.7, night ? '#2a2756' : '#f1dcb8');
          }
        }
        if (i % 10 === 0) yield* step(.35 + .2 * i / N, '铺设路面');
      }

      // ---- boards on the outside of every sharp corner point the way round
      for (let i = 0; i < N; i += 5) {
        const n = nodes[i], turn = n.curve / n.step;
        if (Math.abs(turn) < .021 || tunnel[i]) continue;
        const way = Math.sign(turn), side = -way * 12.35, sn = Math.sin(n.h), cs = Math.cos(n.h);
        const P = (x, y, back) => [n.x + n.rx * (side + x) - sn * back, n.y + y, n.z + n.rz * (side + x) - cs * back];
        for (const x of [-.45, .45]) boxed(land, n, side + x, .7, .12, 1.4, .12, '#5a5563');
        land.quad(P(-.5, 1.3, 0), P(.5, 1.3, 0), P(.5, 2.9, 0), P(-.5, 2.9, 0), night ? '#120f2b' : '#23202b');
        for (const o of [-.22, .16]) for (const v of [-1, 1]) glow.quad(P(way * o - way * .16, 2.1 + v * .6, .04), P(way * o + way * .06, 2.1 + v * .6, .04), P(way * o + way * .3, 2.1, .04), P(way * o + way * .08, 2.1, .04), night ? neonB : '#ffd21f');
      }
      yield* step(.56, '架起桥梁');

      // ---- tunnels: a tall vault well outside the rail, lit hoops, and a hill or a hull around it
      for (let i = 0; i < N; i++) {
        const a = nodes[i], q = nodes[(i + 1) % N], next = tunnel[(i + 1) % N], STEPS = 16;
        if (!tunnel[i]) continue;
        // Straight walls and a rounded roof, so there is height to spare right up to the rail.
        const ring = (n, k, w, h) => { const t = k / STEPS * Math.PI, c = Math.cos(t), side = -Math.sign(c) * Math.sqrt(Math.abs(c)) * w; return [n.x + n.rx * side, n.y + Math.sqrt(Math.abs(Math.sin(t))) * h - .1, n.z + n.rz * side]; };
        if (next) for (let k = 0; k < STEPS; k++) {
          const wall = night ? tint('#2a2466', '#4a3fa0', ((k + i) % 5) / 5) : tint('#c98458', '#e7a873', hash(i, k));
          land.quad(ring(a, k, 13, 9.8), ring(q, k, 13, 9.8), ring(q, k + 1, 13, 9.8), ring(a, k + 1, 13, 9.8), wall);
          land.quad(ring(a, k, 19, 13), ring(q, k, 19, 13), ring(q, k + 1, 19, 13), ring(a, k + 1, 19, 13), night ? '#211d48' : k < 3 || k > 12 ? '#d08a5a' : tint('#8fc25a', '#b9d06e', hash(i >> 2, k >> 1)));
        }
        if (i % (night ? 3 : 5) === 0) for (let k = 0; k < STEPS; k++) {
          const p = ring(a, k, 12.9, 9.7), r = ring(a, k + 1, 12.9, 9.7), dx = Math.sin(a.h) * (night ? .3 : .22), dz = Math.cos(a.h) * (night ? .3 : .22);
          glow.quad([p[0] - dx, p[1], p[2] - dz], [p[0] + dx, p[1], p[2] + dz], [r[0] + dx, r[1], r[2] + dz], [r[0] - dx, r[1], r[2] - dz],
            night ? ['#35e6ff', '#ff3fb4', '#8a6cff'][(i / 3) % 3] : '#ffd98a');
        }
        // The two mouths: a face between vault and hill, framed by a bright arch.
        if (!next || !tunnel[(i + N - 1) % N]) for (let k = 0; k < STEPS; k++) {
          const push = next ? -.25 : .25, out = (p, f = 1) => [p[0] + Math.sin(a.h) * push * f, p[1], p[2] + Math.cos(a.h) * push * f];
          land.quad(ring(a, k, 13, 9.8), ring(a, k + 1, 13, 9.8), ring(a, k + 1, 19, 13), ring(a, k, 19, 13), night ? '#2a2560' : k & 1 ? '#e8a469' : '#dc9559');
          (night ? glow : land).quad(out(ring(a, k, 12.95, 9.75)), out(ring(a, k + 1, 12.95, 9.75)), out(ring(a, k + 1, 14.2, 10.9)), out(ring(a, k, 14.2, 10.9)), night ? '#35e6ff' : k & 1 ? '#fff3dc' : '#e63b35');
        }
        if (i % 6 === 0) yield* step(.57, '开凿隧道');
      }

      // ---- gates over the road
      for (let i = 0; i < N; i++) {
        const n = nodes[i];
        if (night && inZone(T, 'arches', i) && i % 10 === 0) {
          const color = i % 20 ? '#ff3fb4' : '#35e6ff', other = i % 20 ? '#35e6ff' : '#ff3fb4';
          // A speed gate: two legs, a beam, and arrows of light.
          for (const s of [-1, 1]) {
            boxed(land, n, s * 12.2, 4, .8, 8, .8, '#2b2858');
            boxed(glow, n, s * 11.95, 4, .16, 7.6, .9, color);
          }
          boxed(land, n, 0, 8.5, 25.2, 1.5, .8, '#2b2858');
          boxed(glow, n, 0, 7.65, 23.6, .16, .9, color); boxed(glow, n, 0, 9.35, 25, .16, .9, other);
          for (const x of [-7, -3.5, 0, 3.5, 7]) for (const s of [-1, 1]) {
            const P = (dx, y) => [n.x + n.rx * (x + dx) - Math.sin(n.h) * .45, n.y + y, n.z + n.rz * (x + dx) - Math.cos(n.h) * .45];
            glow.quad(P(0, 8.6), P(0, 9), P(s * .8, 8.3), P(s * .8, 7.95), other);
          }
        }
        if (alps && inZone(T, 'viaduct', i) && i % 12 === 0) {
          // A covered-bridge frame of timber, with a hanging lantern.
          for (const s of [-1, 1]) {
            boxed(land, n, s * 12.2, 3.8, .7, 7.6, .7, '#8a5a30');
            bar(land, at(n, s * 12.2, 5.6), at(n, s * 8.4, 7.6), .4, '#a8713f');
            const o = at(n, 0, 10.2 + n.bank * 0); bar(land, at(n, s * 13, 7.4), o, .5, '#c0392b');
          }
          boxed(land, n, 0, 7.8, 25, .6, .7, '#a8713f');
          boxed(glow, n, 0, 6.9, .7, .9, .7, '#ffe08a');
        }
        if (i % 60 === 0) yield* step(.6, '架起龙门');
      }
      // The suspension bridge: crimson towers, white hangers.
      const bridge = T.zones.find(z => z.kind === 'bridge');
      if (bridge) {
        const towers = [bridge.from + 10, bridge.to - 10], red = '#e2362f', white = '#fff8ea';
        for (const s of [-1, 1]) {
          const side = s * 13.1;
          for (const i of towers) {
            const n = nodes[i], p = at(n, side), foot = base - 5, tall = n.y + 21 - foot;
            land.add(new THREE.BoxGeometry(1.6, tall, 1.9), red, [p[0], foot + tall / 2, p[2]], [0, n.h, 0]);
            for (const y of [7.5, 14, 20.4]) land.add(new THREE.BoxGeometry(1.9, .5, 2.2), white, [p[0], n.y + y, p[2]], [0, n.h, 0]);
            glow.add(new THREE.SphereGeometry(.7, 10, 8), '#ffd98a', [p[0], n.y + 22, p[2]]);
            land.add(new THREE.CylinderGeometry(2.6, 3.4, 5, 10), '#fff1d6', [p[0], base + .5, p[2]]);
          }
          let prev = null;
          for (let i = bridge.from; i <= bridge.to; i += 3) {
            const n = nodes[i], p = at(n, side);
            const u = i < towers[0] ? (i - bridge.from) / 10 : i > towers[1] ? (bridge.to - i) / 10 : (2 * (i - towers[0]) / (towers[1] - towers[0]) - 1) ** 2;
            const h = i < towers[0] || i > towers[1] ? 1 + u * u * 19 : 3 + u * 17, top = [p[0], n.y + h, p[2]];
            if (prev) bar(land, prev, top, .5, red);
            bar(land, [p[0], n.y - .2, p[2]], top, .16, white);
            prev = top;
          }
          yield* step(.61, '架起桥梁');
        }
        for (const i of towers) for (const y of [11.5, 19.5]) boxed(land, nodes[i], 0, y, 26, 1.3, 1.1, y > 15 ? red : white);
        for (const i of towers) for (const s of [-1, 1]) bar(land, at(nodes[i], s * 12.6, 12), at(nodes[i], -s * 12.6, 19.2), .4, white);
      }
      yield* step(.62, '架起桥梁');

      // ---- start and finish: gantry, turning chequered drum, grandstands, bunting
      // (By night a viaduct crosses right over the line, so the gantry stands just past it.)
      const first = nodes[night ? 9 : 0], party = ['#ff4b3e', '#ffd21f', '#22b8f0', '#59d16b', '#ff7ac0', '#ffffff'];
      for (const s of [-1, 1]) {
        boxed(land, first, s * 12.5, 5, 1.1, 10, 1.1, night ? '#2b2858' : '#ffffff');
        for (let y = 1; y < 9; y += 2) boxed(night ? glow : land, first, s * 12.5, y, 1.16, .9, 1.16, y % 4 === 1 ? party[0] : party[1]);
      }
      boxed(land, first, 0, 8.3, 25, 2.6, .7, night ? '#17142f' : '#1f2f6b');
      for (const y of [6.95, 9.65]) boxed(glow, first, 0, y, 25, .18, .8, y > 8 ? '#ffd21f' : '#ff4b3e');
      write(glow, 'HAPPY RACE', first, 0, 7.45, .34, party.slice(0, 5));
      const wheel = Karts.bin(THREE);
      for (let c = 0; c < 26; c++) for (let k = 0; k < 10; k++) {
        const p = (u, v) => { const a = v / 10 * TAU; return [-11.7 + u * .9, Math.sin(a) * .95, Math.cos(a) * .95]; };
        wheel.quad(p(c, k), p(c + 1, k), p(c + 1, k + 1), p(c, k + 1), (c + k) & 1 ? '#17151f' : '#ffffff');
      }
      drum = new THREE.Group();
      drum.add(new THREE.Mesh(wheel.geometry(), vertexMaterial(THREE.MeshLambertMaterial, { side: THREE.DoubleSide })));
      drum.position.set(first.x, first.y + 10.9, first.z); drum.rotation.order = 'YXZ'; drum.rotation.y = first.h;
      world.add(drum);
      yield* step(.63, '搭起看台');
      for (const s of [-1, 1]) for (let i = 406; i < 432; i += 2) {
        const a = nodes[i % N];
        if (i > 416 && i < 422) continue;
        if (!clearOfRoad(T, a.x + a.rx * s * 21, a.z + a.rz * s * 21, 19)) continue;
        // The stand's own foundation, five steps, a crowd that bounces, and a striped awning.
        const depth = a.step * 2 + .1;
        for (let row = 0; row < 5; row++) {
          const side = s * (14.6 + row * 1.5), top = .5 + row * .85;
          boxed(land, a, side, top / 2 - 2, 1.5, top + 4, depth, night ? '#2b2858' : row & 1 ? '#f4ead7' : '#dfe7f2');
          for (let m = 0; m < 4; m++) {
            const pick = hash(i * 7 + m, row + (s > 0 ? 9 : 0));
            if (pick < .1) continue;
            const along = (m - 1.5) * depth / 4, coat = party[Math.floor(pick * 97) % 6];
            alive.sway = .1 + hash(m, i + row) * .16;
            boxed(alive, a, side, top + .4, .5, .8, .5, coat, along);
            boxed(alive, a, side, top + 1, .36, .4, .36, ['#f2c39b', '#c98a5f', '#8a5a3c'][Math.floor(pick * 31) % 3], along);
            if (pick > .8) boxed(alive, a, side - s * .1, top + 1.6, .1, .8, .1, coat, along + .3);
            alive.sway = 0;
          }
        }
        boxed(land, a, s * 21.4, 3.6, .3, 9, .3, '#ffffff');
        const roof = (x, y, k) => { const p = at(a, s * x, y); return [p[0] + Math.sin(a.h) * k * depth, p[1], p[2] + Math.cos(a.h) * k * depth]; };
        for (let k = 0; k < 2; k++) glow.quad(roof(14, 7.4, k / 2 - .5), roof(14, 7.4, k / 2), roof(22, 8.6, k / 2), roof(22, 8.6, k / 2 - .5), (i / 2 + k) & 1 ? (night ? '#b9b2ff' : '#fff6ea') : night ? '#6a2fd0' : '#f0503f');
        yield* step(.64, '搭起看台');
      }
      // Bunting across the road round the line, and pennants along the shelf.
      const flag = (p, dx, dz, w, color) => {
        const tip = [p[0] + dx * w / 2, p[1] - .95, p[2] + dz * w / 2], q = [p[0] + dx * w, p[1], p[2] + dz * w];
        alive.blend(p, q, tip, tip, color, color, 0, .2);
      };
      for (const i of night ? [396, 407, 18, 28] : [398, 410, 10, 22]) {
        const n = nodes[i];
        if (tunnel[i]) continue;
        for (const s of [-1, 1]) boxed(land, n, s * 12.4, 4.9, .3, 9.8, .3, '#ffffff');
        for (let k = 0; k < 20; k++) {
          const s0 = 12.3 - k * 1.23, sag = v => 9.6 - 1.7 * (1 - (v / 12.3) ** 2), p = at(n, s0, sag(s0) + n.bank * clamp(s0, -HALF, HALF)), q = at(n, s0 - 1.23, sag(s0 - 1.23) + n.bank * clamp(s0 - 1.23, -HALF, HALF));
          alive.blend(p, [p[0] + (q[0] - p[0]) * .85, q[1], p[2] + (q[2] - p[2]) * .85], [(p[0] + q[0]) / 2, p[1] - 1.05, (p[2] + q[2]) / 2], [(p[0] + q[0]) / 2, p[1] - 1.05, (p[2] + q[2]) / 2], party[k % 5], party[k % 5], 0, .16);
        }
      }
      for (let i = 0; i < N; i += 14) for (const s of [-1, 1]) {
        if (tunnel[i] || inZone(T, 'bridge', i) || (night && !open[i])) continue;
        const n = nodes[i], p = at(n, s * 12.1, 4.6), color = party[(i / 14 + (s > 0 ? 2 : 0)) % 5];
        boxed(land, n, s * 12.1, 2.3, .14, 4.8, .14, night ? '#5a55a8' : '#ffffff');
        // A tall feather banner, fluttering along the road.
        const f = (k, y) => [p[0] - Math.sin(n.h) * k, p[1] + y, p[2] - Math.cos(n.h) * k];
        alive.blend(f(0, 0), f(0, -2.4), f(1.35, -2.1), f(1.35, -.15), color, tint(color, '#ffffff', .35), 0, .16);
      }
      yield* step(.67, '挂起彩旗');

      // ---- ramps: a striped wedge up to the lip, arrows on top
      for (const r of T.ramps) {
        const steps = 8, point = (k, side, up = .06) => {
          const s = r.s + (r.lip - r.s) * k / steps, p = T.spot(s, side);
          return [p.x, p.y + up + Core.RAMP_HEIGHT * k / steps, p.z];
        };
        for (let k = 0; k < steps; k++) {
          glow.quad(point(k, -7.6), point(k + 1, -7.6), point(k + 1, 7.6), point(k, 7.6), k & 1 ? '#ffd21f' : '#ff5a2a');
          for (const side of [-7.6, 7.6]) {
            const lo = point(k, side), hi = point(k + 1, side);
            land.quad(lo, hi, [hi[0], hi[1] - Core.RAMP_HEIGHT * (k + 1) / steps, hi[2]], [lo[0], lo[1] - Core.RAMP_HEIGHT * k / steps, lo[2]], '#7a2f6a');
          }
        }
        for (const side of [-4.4, 0, 4.4]) for (const s of [-1, 1])
          glow.quad(point(2.5, side + s * 1.5, .1), point(4, side + s * 1.5, .1), point(6.6, side, .1), point(5.1, side, .1), '#ffffff');
        const l = point(steps, -7.6), q = point(steps, 7.6);
        land.quad(l, q, [q[0], q[1] - Core.RAMP_HEIGHT, q[2]], [l[0], l[1] - Core.RAMP_HEIGHT, l[2]], '#3b1c3c');
      }

      // ---- what grows and stands beside the road
      if (coast) {
        const palm = (x, y, z, tall, lean, dir, seed) => {
          let px = x, py = y, pz = z;
          for (let k = 0; k < 3; k++) {
            const f = lean * (k + 1) * .55, nx = px + Math.sin(dir) * f, ny = py + tall / 3, nz = pz + Math.cos(dir) * f;
            bar(land, [px, py, pz], [nx, ny + .1, nz], .52 - k * .09, k & 1 ? '#b98350' : '#a87245');
            px = nx; py = ny; pz = nz;
          }
          for (const k of [0, 2, 4]) land.add(new THREE.IcosahedronGeometry(.27, 0), '#8a5228', [px + Math.sin(k) * .35, py - .2, pz + Math.cos(k) * .35]);
          for (let k = 0; k < 9; k++) {
            const a = k / 9 * TAU + seed, sn = Math.sin(a), cs = Math.cos(a), w = .62, green = ['#2f9e4f', '#46b85c', '#6acb5a'][k % 3];
            const P = (r, up, o) => [px + sn * r + cs * o, py + up, pz + cs * r - sn * o];
            alive.blend(P(.1, .1, -.12), P(.1, .1, .12), P(1.7, .75, w), P(1.7, .75, -w), green, green, 0, .07);
            alive.blend(P(1.7, .75, -w), P(1.7, .75, w), P(3.5, -.55, .16), P(3.5, -.55, -.16), green, tint(green, '#e8f08a', .3), .07, .24);
          }
        };
        for (let i = 0, k = 0; i < N; i += 6) for (const s of [-1, 1]) {
          if (open[i] || tunnel[i] || tunnel[(i + 6) % N] || tunnel[(i + N - 6) % N] || inZone(T, 'stands', i)) continue;
          if (!inZone(T, 'palms', i) && hash(i, s) > .55) continue;
          const n = nodes[i], side = s * (16 + hash(i, 3) * 2.4), x = n.x + n.rx * side, z = n.z + n.rz * side;
          if (!clearOfRoad(T, x, z, 15.4)) continue;
          palm(x, Math.min(n.y - .3, groundY(x, z)) - .2, z, 7.6 + hash(i, 6) * 3, .5 + hash(i, 7), Math.atan2(n.rx * s, n.rz * s) + (hash(i, 8) - .5) * 1.6, i);
          if (++k % 3 === 0) yield* step(.68, '种下棕榈');
        }
        for (let k = 0, made = 0; k < 900 && made < 46; k++) {
          const x = x0 + hash(k, 21) * cols * CELL, z = z0 + hash(k, 22) * rows * CELL, y = groundY(x, z);
          if (y < base + .5 || y > base + 14 || !clearOfRoad(T, x, z, 25)) continue;
          made++;
          if (made % 3 === 0) palm(x, y - .2, z, 6 + hash(k, 6) * 3, .8, hash(k, 7) * TAU, k);
          else if (made % 3 === 1) {                       // parasol and towel
            const color = party[made % 5];
            bar(land, [x, y - .2, z], [x, y + 2.3, z], .12, '#ffffff');
            land.add(new THREE.ConeGeometry(1.9, .8, 8, 1, true), color, [x, y + 2.5, z]); land.add(new THREE.ConeGeometry(1, .43, 8, 1, true), '#ffffff', [x, y + 2.72, z]);
            land.add(new THREE.BoxGeometry(.9, .06, 2), tint(color, '#ffffff', .4), [x + 1.8, y + .12, z]);
          } else {                                         // a white village house with a blue or red roof
            const w = 4 + hash(k, 8) * 2, h = 3.4 + hash(k, 9) * 2.6, turn = hash(k, 10) * TAU;
            land.add(new THREE.BoxGeometry(w, h + 3, w * .9), '#fffaf0', [x, y + h / 2 - 1.5, z], [0, turn, 0]);
            land.add(new THREE.ConeGeometry(w * .82, 1.9, 4), made & 1 ? '#2f86d6' : '#f0653a', [x, y + h + .9, z], [0, turn + Math.PI / 4, 0]);
            for (const v of [-1, 1]) land.add(new THREE.BoxGeometry(w * 1.02, .9, .8), '#3a7fb8', [x, y + h * .6, z], [0, turn + v * .001 + Math.PI / 4 * (v + 1), 0]);
          }
          if (made % 3 === 0) yield* step(.71, '布置海滩');
        }
        // Sailing boats and islands on the open water.
        for (let k = 0, made = 0; k < 80 && made < 11; k++) {
          const a = hash(k, 31) * TAU, r = 150 + hash(k, 32) * 210, x = 95 + Math.sin(a) * r, z = 45 + Math.cos(a) * r, turn = hash(k, 33) * TAU;
          if (!clearOfRoad(T, x, z, 48) || groundY(x, z) > base - 1.5) continue;
          made++;
          const sn = Math.sin(turn), cs = Math.cos(turn), sail = party[made % 5];
          land.add(new THREE.CylinderGeometry(1.5, .8, 1.4, 8), '#ffffff', [x, base + .5, z], [0, turn, 0], [1, 1, 3]);
          bar(land, [x, base, z], [x, base + 11, z], .22, '#8a5a30');
          glow.tri([x, base + 10.6, z], [x, base + 2, z], [x - sn * 5, base + 2, z - cs * 5], '#ffffff');
          glow.tri([x, base + 9.4, z], [x, base + 2, z], [x + sn * 3.8, base + 2, z + cs * 3.8], sail);
        }
        yield* step(.73, '扬起风帆');
      }
      if (alps) {
        const pine = (x, y, z, size, leaf, seed) => {
          land.add(new THREE.CylinderGeometry(.25 * size, .4 * size, 2.4 * size, 5), '#7a4d2b', [x, y + .8 * size, z]);
          for (let t = 0; t < 3; t++) land.add(new THREE.ConeGeometry((2.5 - t * .6) * size, 2.9 * size, 7, 1, true), tint(leaf, '#ffffff', t * .07), [x, y + (2.9 + t * 1.6) * size, z], [0, seed + t, 0]);
        };
        const round = (x, y, z, size, leaf, seed) => {
          land.add(new THREE.CylinderGeometry(.3 * size, .42 * size, 2.8 * size, 5), '#7a4d2b', [x, y + 1.2 * size, z]);
          land.add(new THREE.IcosahedronGeometry(2.1 * size, 1), leaf, [x, y + 4 * size, z], [seed, seed, 0], [1, 1.15, 1]);
          land.add(new THREE.IcosahedronGeometry(1.4 * size, 0), tint(leaf, '#ffffff', .16), [x + 1.2 * size, y + 5 * size, z + .5 * size], [seed, 0, 0]);
        };
        for (let k = 0, made = 0; k < 2400 && made < 330; k++) {
          let x, z;
          if (k % 3) {                                     // two in three line the road
            const n = nodes[Math.floor(hash(k, 1) * N)], side = (hash(k, 2) < .5 ? -1 : 1) * (15.5 + hash(k, 3) ** 1.6 * 34);
            x = n.x + n.rx * side; z = n.z + n.rz * side;
          } else { x = x0 + hash(k, 21) * cols * CELL; z = z0 + hash(k, 22) * rows * CELL; }
          const near = nearRoad(T, x, z), y = groundY(x, z);
          if (near.d2 < 14.9 ** 2 || open[near.i] && near.d2 < 21 ** 2 || y > 33 || (inZone(T, 'stands', near.i) && near.d2 < 27 ** 2) || inZone(T, 'waterfall', near.i) && near.d2 < 40 ** 2) continue;
          made++;
          const size = .85 + hash(k, 7) * .75, kind = hash(k, 8), grove = noise(x / 30 + 3, z / 30);
          if (grove > .56 || kind > .86) round(x, y - .3, z, size * .85, ['#f29a2e', '#e8602c', '#f7c23c', '#d8432f'][Math.floor(kind * 40) % 4], k);
          else pine(x, y - .3, z, size, kind > .5 ? '#2f7d52' : '#24694a', k);
          if (made % 4 === 0) yield* step(.68 + .06 * made / 330, '种下树木');
        }
        // Chalets on the slopes, and cows.
        for (let k = 0, made = 0; k < 500 && made < 13; k++) {
          const n = nodes[Math.floor(hash(k, 41) * N)], side = (hash(k, 42) < .5 ? -1 : 1) * (24 + hash(k, 43) * 14), x = n.x + n.rx * side, z = n.z + n.rz * side, near = nearRoad(T, x, z);
          if (near.d2 < 21.5 ** 2 || open[near.i] || inZone(T, 'waterfall', near.i) || inZone(T, 'stands', near.i)) continue;
          made++;
          const y = groundY(x, z) + .4, turn = Math.atan2(n.x - x, n.z - z), sn = Math.sin(turn), cs = Math.cos(turn), local = (a, u, f) => [x + cs * a + sn * f, y + u, z - sn * a + cs * f];
          land.add(new THREE.BoxGeometry(8, 7, 6.4), '#fff4e0', [x, y - 1, z], [0, turn, 0]);
          land.add(new THREE.BoxGeometry(8.4, 2.4, 6.8), '#a5672f', [x, y + 3.2, z], [0, turn, 0]);
          for (const s of [-1, 1]) {
            land.quad(local(s * 5.4, 3.6, -4.2), local(s * 5.4, 3.6, 4.6), local(0, 7.8, 4.6), local(0, 7.8, -4.2), k & 1 ? '#c5402c' : '#b5532e');
            glow.quad(local(s * 2.2 - .7, .4, 3.26), local(s * 2.2 + .7, .4, 3.26), local(s * 2.2 + .7, 1.7, 3.26), local(s * 2.2 - .7, 1.7, 3.26), '#ffe08a');
            land.quad(local(s * 2.2 - .9, .1, 3.5), local(s * 2.2 + .9, .1, 3.5), local(s * 2.2 + .9, .45, 3.7), local(s * 2.2 - .9, .45, 3.7), ['#ff5a7a', '#ff8a3c'][made & 1]);
            land.tri(local(-4.2, 4.3, s * 3.4), local(4.2, 4.3, s * 3.4), local(0, 7.5, s * 3.4), '#c98d55');
          }
          land.add(new THREE.BoxGeometry(1, 2.6, 1), '#8d8790', [x + cs * 2.4, y + 7.2, z - sn * 2.4], [0, turn, 0]);
          const m = local(-8, 0, 5), my = groundY(m[0], m[2]);
          if (clearOfRoad(T, m[0], m[2], 15)) {
            land.add(new THREE.BoxGeometry(1, 1, 1.9), '#ffffff', [m[0], my + 1.2, m[2]], [0, k, 0]); land.add(new THREE.BoxGeometry(1.03, .5, .7), '#4a3328', [m[0], my + 1.4, m[2]], [0, k, 0]);
            land.add(new THREE.BoxGeometry(.6, .6, .7), '#ffffff', [m[0] + Math.sin(k) * 1.2, my + 1.7, m[2] + Math.cos(k) * 1.2], [0, k, 0]); land.add(new THREE.BoxGeometry(.8, 1, 1.5), '#e8c9b0', [m[0], my + .4, m[2]], [0, k, 0], [.8, .9, 1]);
          }
          yield* step(.75, '点亮木屋');
        }
        // The great peaks: rings of rock with a ragged snow line.
        for (let k = 0; k < 15; k++) {
          const a = k / 15 * TAU + hash(k, 4) * .25, r = 330 + hash(k, 5) * 150, x = 125 + Math.sin(a) * r, z = 30 + Math.cos(a) * r, h = 110 + hash(k, 6) * 120, w = 88 + hash(k, 7) * 50, S = 11, R = 6;
          const p = (j, l) => { const m = (j + S) % S, q = l / R, wide = w * (1 - q) ** 1.12 * (.8 + hash(k * 31 + m, l) * .42), e = m / S * TAU + k; return [x + Math.sin(e) * wide, base - 4 + h * q * (l === R ? 1 : .94 + hash(k * 17 + m, l + 3) * .12), z + Math.cos(e) * wide]; };
          for (let l = 0; l < R; l++) for (let j = 0; j < S; j++) {
            const line = l / R + (hash(k * 7 + j, 2) - .5) * .28, lit = hash(j + k, l) * .22;
            const color = line > .42 ? tint('#ffffff', '#bcd8f7', lit * 2.4) : l < 1 ? tint('#5e9a56', '#7a9a6a', lit * 3) : tint('#8a93b4', '#6f7698', lit * 4);
            land.quad(p(j, l), p(j + 1, l), p(j + 1, l + 1), p(j, l + 1), color);
          }
          if (k % 3 === 0) yield* step(.77, '堆起雪峰');
        }
      }
      if (coast) for (let k = 0; k < 12; k++) {            // headlands on the horizon, open sea towards the sun
        const a = k / 12 * TAU + hash(k, 4) * .2, r = 480 + hash(k, 5) * 90, h = 30 + hash(k, 6) * 55, w = 70 + hash(k, 7) * 60, x = 95 + Math.sin(a) * r, z = 45 + Math.cos(a) * r;
        if (Math.sin(a) * theme.sunDir[0] + Math.cos(a) * theme.sunDir[2] > .35) continue;
        land.add(new THREE.ConeGeometry(w, h, 8, 1, true), '#e2a270', [x, base + h / 2 - 2, z], [0, k, 0]); land.add(new THREE.ConeGeometry(w * .62, h * .62, 8, 1, true), '#8dbb62', [x, base + h * .7 - 1.6, z], [0, k, 0], [1.03, 1.02, 1.03]);
      }
      // Balloons over the day tracks.
      if (!night) {
        const air = Karts.bin(THREE);
        for (let k = 0; k < 7; k++) {
          const a = k / 7 * TAU + .4, r = 120 + hash(k, 51) * 110, x = Math.sin(a) * r, z = Math.cos(a) * r, y = 62 + hash(k, 52) * 45, s = 6 + hash(k, 53) * 3;
          for (let g = 0; g < 8; g++) air.add(new THREE.SphereGeometry(s, 2, 9, g / 8 * TAU, TAU / 8), g & 1 ? '#ffffff' : party[k % 5], [x, y, z], [0, 0, 0], [1, 1.18, 1]);
          air.add(new THREE.CylinderGeometry(s * .38, s * .14, s * .5, 8, 1, true), party[k % 5], [x, y - s * 1.28, z]);
          air.add(new THREE.BoxGeometry(s * .3, s * .26, s * .3), '#a8713f', [x, y - s * 1.75, z]);
          yield [.78, '放飞气球'];
        }
        floats = new THREE.Group();
        floats.add(new THREE.Mesh(air.geometry(), vertexMaterial(THREE.MeshLambertMaterial, { side: THREE.DoubleSide })));
        floats.position.set((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2);
        world.add(floats);
      }
      yield* step(.79, '放飞气球');

      if (night) {
        // Streets of light far below, then the skyline: lit windows are one repeating texture.
        for (let k = -9; k <= 9; k++) for (const [w, color] of [[.5, k % 3 ? '#3a2f8f' : '#35e6ff']]) {
          const x = k * 34, z = k * 34;
          glow.quad([x - w, base + .02, -300], [x + w, base + .02, -300], [x + w, base + .02, 300], [x - w, base + .02, 300], color);
          glow.quad([-330, base + .03, z - w], [330, base + .03, z - w], [330, base + .03, z + w], [-330, base + .03, z + w], k % 3 ? '#5a2f8f' : '#ff3fb4');
        }
        const pos = [], uv = [], col = [];
        const wallQuad = (p, q, h, y, u, color) => {       // one side of a tower, windows 2.6 m apart
          C.set(color);
          const tall = h / 26, wide = u / 26, v0 = hash(p[0] | 0, p[1] | 0);
          for (const [e, t] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) { const c = e ? q : p; pos.push(c[0], y + t * h, c[1]); uv.push(v0 + e * wide, v0 + t * tall); col.push(C.r, C.g, C.b); }
        };
        for (let k = 0, made = 0; k < 2200 && made < 170; k++) {
          const ringed = k % 2, a = hash(k, 1) * TAU, far = 210 + hash(k, 2) * 150;
          const x = ringed ? Math.sin(a) * far * 1.15 : (hash(k, 3) - .5) * 420, z = ringed ? Math.cos(a) * far : (hash(k, 4) - .5) * 300;
          const w = 9 + hash(k, 5) * 13, d = 9 + hash(k, 6) * 11, reachOut = Math.hypot(w, d) / 2 + 17;
          if (!clearOfRoad(T, x, z, reachOut)) continue;
          made++;
          const h = (ringed ? 40 : 14) + hash(k, 7) ** 2 * (ringed ? 100 : 62), y = base, lit = ['#35e6ff', '#ff3fb4', '#ffd86b', '#8a7bff', '#5cffb0'][k % 5];
          const c = [[x - w / 2, z - d / 2], [x + w / 2, z - d / 2], [x + w / 2, z + d / 2], [x - w / 2, z + d / 2]], body = tint(['#8fb4ff', '#ff9de0', '#ffd9a0', '#a8a0ff'][k % 4], '#ffffff', .3);
          for (let e = 0; e < 4; e++) wallQuad(c[e], c[(e + 1) % 4], h, y, e & 1 ? d : w, body);
          land.add(new THREE.BoxGeometry(w + .4, 1, d + .4), '#1c1840', [x, y + h, z]);
          glow.add(new THREE.BoxGeometry(w + .6, .35, d + .6), lit, [x, y + h + .5, z]);
          if (h > 45) { for (const e of [0, 2]) glow.add(new THREE.BoxGeometry(.4, h, .4), lit, [c[e][0], y + h / 2, c[e][1]]); bar(land, [x, y + h, z], [x, y + h + 13, z], .4, '#3a3670'); glow.add(new THREE.OctahedronGeometry(.9), '#ff5a5a', [x, y + h + 13.4, z]); }
          if (made % 8 === 0) yield* step(.68 + .1 * made / 170, '点亮天际线');
        }
        const towers = new THREE.BufferGeometry();
        towers.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); towers.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); towers.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        staticMesh(towers, vertexMaterial(THREE.MeshBasicMaterial, { map: windows, side: THREE.DoubleSide }));
        yield [.79, '点亮天际线'];
        // Holo-billboards on masts beside the deck.
        for (let i = 24, k = 0; i < N - 12; i += 26, k++) {
          if (tunnel[i] || tunnel[(i + 6) % N] || inZone(T, 'arches', i)) continue;
          const n = nodes[i], s = k & 1 ? -1 : 1, mid = s * 18.4, color = ['#35e6ff', '#ff3fb4', '#ffd21f'][k % 3];
          if (!clearOfRoad(T, n.x + n.rx * mid, n.z + n.rz * mid, 17)) continue;
          boxed(land, n, s * 12.35, 3, .4, 6.4, .4, '#3a3670'); bar(land, at(n, s * 12.35, 6), at(n, mid, 7.6), .35, '#3a3670');
          const P = (x, y, back = 0) => [n.x + n.rx * x - Math.sin(n.h) * back, n.y + y, n.z + n.rz * x - Math.cos(n.h) * back];
          glow.blend(P(mid - 5, 6), P(mid + 5, 6), P(mid + 5, 12), P(mid - 5, 12), tint('#1a1240', color, .5), tint('#1a1240', color, .14));
          for (const y of [5.8, 12]) glow.quad(P(mid - 5.2, y, .1), P(mid + 5.2, y, .1), P(mid + 5.2, y + .25, .1), P(mid - 5.2, y + .25, .1), color);
          write(glow, k % 2 ? 'HAPPY' : 'GO GO', n, mid, 7.6, .32, '#ffffff', .2);
        }
        for (const [x, z] of [[-60, 0], [70, 10]]) {
          const beam = staticMesh(new THREE.ConeGeometry(16, 220, 14, 1, true).rotateX(Math.PI).translate(0, 110, 0), new THREE.MeshBasicMaterial({ color: x < 0 ? '#ff3fb4' : '#35e6ff', transparent: true, opacity: .09, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
          beam.position.set(x, base, z); beam.userData.sweep = true;
          beams.push(beam);
        }
      }
      yield* step(.81, '点亮地标');

      // ---- landmarks
      const light = T.zones.find(z => z.kind === 'lighthouse');
      if (light) {
        const i = (light.from + light.to) >> 1, n = nodes[i], out = n.curve > 0 ? -1 : 1;
        let d = 27, x = 0, z = 0;
        do { x = n.x + n.rx * out * d; z = n.z + n.rz * out * d; d += 3; } while (!clearOfRoad(T, x, z, 25) && d < 90);
        const foot = Math.max(n.y - 1, base + 4);
        land.add(new THREE.CylinderGeometry(7, 9.5, foot - base + 6, 10), '#d98a56', [x, (foot + base - 6) / 2, z]); land.add(new THREE.CylinderGeometry(7.1, 7.1, .5, 10), '#8fc25a', [x, foot + .1, z]);
        for (let k = 0; k < 7; k++) land.add(new THREE.CylinderGeometry(3 - k * .24, 3.24 - k * .24, 2.9, 16), k & 1 ? '#e63b35' : '#ffffff', [x, foot + 1.6 + k * 2.9, z]);
        land.add(new THREE.CylinderGeometry(2.4, 2.4, .4, 16), '#ffffff', [x, foot + 20.6, z]);
        glow.add(new THREE.CylinderGeometry(1.4, 1.4, 2.2, 12), '#fff2b0', [x, foot + 21.9, z]);
        land.add(new THREE.ConeGeometry(2.2, 2, 14), '#e63b35', [x, foot + 24, z]);
        land.add(new THREE.BoxGeometry(4.6, 3.4, 4), '#fffaf0', [x + 3.4, foot + 1.8, z]); land.add(new THREE.ConeGeometry(3.6, 1.8, 4), '#2f86d6', [x + 3.4, foot + 4.3, z], [0, Math.PI / 4, 0]);
        const beam = staticMesh(new THREE.ConeGeometry(4.5, 52, 12, 1, true).rotateX(-Math.PI / 2).translate(0, 0, 26),
          new THREE.MeshBasicMaterial({ color: 0xfff0b0, transparent: true, opacity: .13, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
        beam.position.set(x, foot + 21.9, z);
        beams.push(beam);
      }
      const fall = T.zones.find(z => z.kind === 'waterfall');
      if (fall) {
        // A cliff on the outside of the canyon jump, the river falling past the deck into a pool.
        const i = 286, n = nodes[i], out = nearRoad(T, n.x + n.rx * 40, n.z + n.rz * 40).d2 > nearRoad(T, n.x - n.rx * 40, n.z - n.rz * 40).d2 ? 1 : -1;
        const x = n.x + n.rx * out * 25, z = n.z + n.rz * out * 25, top = n.y + 19, tall = top - base, face = Math.atan2(nodes[262].x - x, nodes[262].z - z), cx = Math.cos(face), cz = -Math.sin(face);
        for (let k = -5; k <= 5; k++) {
          const w = 7.5, back = 4.5 + hash(k + 9, 1) * 3 + (k ? 0 : 2), h = tall + (k ? 2 + hash(k + 9, 2) * 9 - Math.abs(k) * 2.6 : -1), px = x + cx * k * 6.2 - Math.sin(face) * back, pz = z + cz * k * 6.2 - Math.cos(face) * back;
          if (!clearOfRoad(T, px, pz, 19)) continue;
          for (let l = 0; l < 4; l++) land.add(new THREE.CylinderGeometry(w * (.62 - l * .07), w * (.7 - l * .07), h / 4 + .2, 7), tint(['#7d8099', '#93879a', '#8a93a8', '#a59c9c'][(l + k + 8) % 4], '#ffffff', l * .05), [px, base + h * (l + .5) / 4, pz], [0, k + l * .5, 0]);
          land.add(new THREE.CylinderGeometry(w * .42, w * .5, .8, 7), '#79bf55', [px, base + h + .3, pz], [0, k, 0]);
          yield* step(.815, '点亮地标');
        }
        yield* step(.82, '点亮地标');
        falls.repeat.set(2, 3);
        for (const [w, o, opacity] of [[11, 0, 1], [7, .7, .75]]) {
          const water = staticMesh(new THREE.PlaneGeometry(w, tall), new THREE.MeshBasicMaterial({ map: falls, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }));
          water.position.set(x + Math.sin(face) * o, base + tall / 2, z + Math.cos(face) * o); water.rotation.y = face;
        }
        glow.add(new THREE.CircleGeometry(15, 22), '#53c8f5', [x, Math.max(base, groundY(x, z)) + .5, z], [-Math.PI / 2, 0, 0]);
        const spray = Karts.bin(THREE);
        spray.sway = .6;
        for (let k = 0; k < 26; k++) { const a = hash(k, 1) * TAU, r = hash(k, 2) * 10, s = 1.4 + hash(k, 3) * 2.4; spray.add(new THREE.IcosahedronGeometry(s, 1), '#ffffff', [x + Math.sin(a) * r, Math.max(base, groundY(x, z)) + 1 + hash(k, 4) * 4, z + Math.cos(a) * r]); }
        for (let k = 0; k < 10; k++) spray.add(new THREE.IcosahedronGeometry(1 + hash(k, 5), 1), '#ffffff', [x + cx * (k - 5) * 1.1, top - .3, z + cz * (k - 5) * 1.1]);
        mist = staticMesh(spray.geometry(), lively(THREE.MeshBasicMaterial, { transparent: true, opacity: .42, depthWrite: false }));
      }
      yield* step(.82, '点亮地标');
      if (T.zones.some(z => z.kind === 'clouds')) {        // the sea of cloud between the peaks
        const sea = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: .8, depthWrite: false }), 90);
        let k = 0;
        for (let n = 0; n < 700 && k < 90; n++) {
          if (n % 60 === 59) yield [.83, '铺开云海'];
          const a = hash(n, 11) * TAU, r = 190 + hash(n, 12) * 170, x = 125 + Math.sin(a) * r, z = 30 + Math.cos(a) * r, w = 16 + hash(n, 13) * 24;
          if (!clearOfRoad(T, x, z, w + 40)) continue;
          place(sea, k++, x, 4 + hash(n, 14) * 13, z, 0, hash(n, 15) * TAU, 0, w, w * .2, w * .6);
        }
        sea.count = k; sea.frustumCulled = false;
        world.add(sea);
      }
      for (const _ of flush(true)) yield [.85, '合并网格'];

      // Boost pads share one scrolling chevron texture.
      const pos = [], uv = [], index = [];
      for (const i of T.pads) for (let k = -3; k < 3; k++) {
        const a = nodes[(i + k + N) % N], b = nodes[(i + k + 1 + N) % N], o = pos.length / 3;
        pos.push(...at(a, -4, .09), ...at(b, -4, .09), ...at(a, 4, .09), ...at(b, 4, .09));
        uv.push(0, (k + 3) / 2, 0, (k + 4) / 2, 1, (k + 3) / 2, 1, (k + 4) / 2);
        index.push(o, o + 1, o + 2, o + 2, o + 1, o + 3);
      }
      const padGeometry = new THREE.BufferGeometry();
      padGeometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      padGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      padGeometry.setIndex(index);
      pads = staticMesh(padGeometry, new THREE.MeshBasicMaterial({ map: chevrons, side: THREE.DoubleSide }));

      // Crystal item boxes with a "?" inside.
      boxCrystals = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1.15),
        new THREE.MeshBasicMaterial({ color: 0x8fe8ff, transparent: true, opacity: .42, depthWrite: false }), T.boxes.length);
      const mark = Karts.bin(THREE), block = (x, y) => mark.add(new THREE.BoxGeometry(.17, .17, .17), '#fff3a0', [x * .16, y * .16, 0]);
      for (const [x, y] of [[-2, 1], [-2, 2], [-1, 3], [0, 3], [1, 3], [2, 2], [2, 1], [1, 0], [0, -1], [0, -3]]) block(x, y);
      boxMarks = new THREE.InstancedMesh(mark.geometry(), vertexMaterial(THREE.MeshBasicMaterial), T.boxes.length);
      for (const mesh of [boxCrystals, boxMarks]) { mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.userData.passable = true; world.add(mesh); }
      yield [.88, '准备发车'];
    }

    /* Uploads and shader compiles happen at the first draw. Do them one object at a time into a single pixel while the
       lobby is on screen, so the race itself starts without a hitch. */
    function* prime(renderer) {
      const roots = [...world.children, ...actors.children, lines], seen = roots.map(o => o.visible), culled = [];
      camera.position.set(track.nodes[0].x, track.nodes[0].y + 3, track.nodes[0].z);
      camera.updateMatrixWorld();
      for (let i = 0; i < roots.length; i++) {
        for (const o of roots) o.visible = false;
        roots[i].visible = true;
        culled.length = 0;
        roots[i].traverse(o => { if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
        renderer.setViewport?.(0, 0, 1, 1);
        renderer.render(scene, camera);
        renderer.setViewport?.(0, 0, size[0], size[1]);
        for (const o of culled) o.frustumCulled = true;
        for (let n = 0; n < roots.length; n++) roots[n].visible = seen[n];
        yield [.94 + .06 * i / roots.length, '热身赛道'];
      }
    }
    function* everything(trackId, renderer, field) {
      yield* build(Core.trackOf(trackId));
      for (const id of field) {
        for (const _ of Karts.prepare(THREE, id)) yield [.9, '整备赛车'];
        yield [.92, '整备赛车'];
      }
      garage(field);
      yield [.94, '热身赛道'];
      if (renderer) yield* prime(renderer);
    }
    // A budgeted loader, like the arena's slicer. field: kart ids to have ready besides the track.
    function load(trackId, renderer = null, field = []) {
      const run = everything(trackId, renderer, field);
      const state = { done: false, progress: 0, label: '', worst: 0 };
      function pump(budget = 4) {
        if (state.done) return state;
        const clock = () => globalThis.performance?.now?.() ?? 0, start = clock();
        let at = start;
        do {
          const next = run.next(), now = clock();
          state.worst = Math.max(state.worst, now - at);
          at = now;
          if (next.done) { state.done = true; state.progress = 1; break; }
          [state.progress, state.label] = next.value;
        } while (budget === Infinity || at - start < budget);
        return state;
      }
      return { pump, state };
    }

    // ------------------------------------------------ racers
    let models = [], ghost = null, size = [960, 540];
    const spare = [];                                      // built karts waiting in the garage, hidden
    function takeKart(id, color) {
      let at = spare.findIndex(m => m.id === id && m.paint() === color);
      if (at < 0) at = spare.findIndex(m => m.id === id);
      let m;
      if (at >= 0) m = spare.splice(at, 1)[0];
      else {
        m = Karts.create(THREE, { kart: id, color });
        m.group.rotation.order = 'YXZ';
        actors.add(m.group);
      }
      if (m.paint() !== color) m.setColor(color);
      m.group.visible = true;
      return m;
    }
    function park(list) {
      for (const m of list) { m.group.visible = false; spare.push(m); }
      while (spare.length > MAX_KARTS + 4) { const m = spare.shift(); actors.remove(m.group); m.dispose(); }
    }
    function garage(field) {
      if (!field.length) return;
      park(field.map((id, k) => takeKart(id, k ? Core.RIVALS[k - 1].color : Core.kartOf(id).color)));
    }
    const prev = new Float32Array(MAX_KARTS * 4), pose = new Float32Array(MAX_KARTS * 4);
    function setField(state) {
      const old = models;
      models = [];
      park(old);
      models = state.karts.slice(0, MAX_KARTS).map(k => takeKart(k.kart, k.color));
      for (let i = models.length; i < MAX_KARTS; i++) {
        place(shadows, i, 0, -999, 0, 0, 0, 0, 0); place(shields, i, 0, -999, 0, 0, 0, 0, 0);
        place(flames, i * 2, 0, -999, 0, 0, 0, 0, 0); place(flames, i * 2 + 1, 0, -999, 0, 0, 0, 0, 0);
        for (let k = 0; k < 2; k++) { place(cores, i * 2 + k, 0, -999, 0, 0, 0, 0, 0); place(jets, i * 2 + k, 0, -999, 0, 0, 0, 0, 0); }
      }
      snapshot(state);
      sparks.life.fill(0); sparks.pos.fill(-999); dust.life.fill(0); dust.pos.fill(-999);
      skidPos.fill(-999); skidGeometry.attributes.position.needsUpdate = true; skidLast.fill(0); confettiData.fill(0);
      follow.ready = false;
    }
    // Remember where everyone was before the next fixed step, for interpolation.
    function snapshot(state) {
      for (let i = 0; i < state.karts.length && i < MAX_KARTS; i++) {
        const k = state.karts[i];
        prev[i * 4] = k.x; prev[i * 4 + 1] = k.y; prev[i * 4 + 2] = k.z; prev[i * 4 + 3] = k.h;
      }
    }
    function burst(pool, x, y, z, amount, spread, up, color) {
      for (let n = 0; n < amount; n++) {
        const a = Math.random() * TAU, r = Math.random() * spread;
        spawn(pool, x, y, z, Math.sin(a) * r, Math.random() * up, Math.cos(a) * r, .35 + Math.random() * .4, color);
      }
    }
    const SPARK = [new THREE.Color('#fff2d0'), new THREE.Color('#2fe3ff'), new THREE.Color('#ff9a1c'), new THREE.Color('#ff3fd4')];
    const DUSTY = new THREE.Color('#d9c6a5'), HIT = new THREE.Color('#ffe25a');
    // Call once after each fixed step, with that step's events.
    function events(state) {
      for (let n = 0; n < state.fx.length; n++) {
        const e = state.fx[n], k = state.karts[e.kart];
        if (!k) continue;
        if (e.type === 'tier') burst(sparks, k.x, k.y + .4, k.z, 26, 5, 4 + e.value, SPARK[e.value]);
        else if (e.type === 'boost') burst(sparks, k.x - Math.sin(k.h) * 2, k.y + .6, k.z - Math.cos(k.h) * 2, 16, 4, 3, SPARK[e.value] || SPARK[1]);
        else if (e.type === 'bump' && e.value !== undefined) {   // sparks where the kart met the rail
          const n = track.nodes[k.i], rail = e.value * (WALL - .1);
          for (let c = 0; c < 22; c++) spawn(sparks, n.x + n.rx * rail, k.y + .3 + Math.random() * .6, n.z + n.rz * rail,
            Math.sin(k.dir) * k.v * .5 - n.rx * e.value * Math.random() * 6, 1 + Math.random() * 4, Math.cos(k.dir) * k.v * .5 - n.rz * e.value * Math.random() * 6, .25 + Math.random() * .3, HIT);
        } else if (e.type === 'land') burst(dust, k.x, k.y + .2, k.z, 18, 6, 2.5, DUSTY);
        else if (e.type === 'hit') burst(sparks, k.x, k.y + .8, k.z, 30, 9, 6, HIT);
        else if (e.type === 'block') burst(sparks, k.x, k.y + .8, k.z, 24, 8, 5, SPARK[1]);
        else if (e.type === 'zapped') burst(sparks, k.x, k.y + 1.4, k.z, 24, 4, 5, SPARK[3]);
        else if (e.type === 'finish' && e.kart === state.player.id) for (let i = 0; i < CONFETTI; i++) {
          const j = i * 7;
          confettiData[j] = k.x + (Math.random() - .5) * 10; confettiData[j + 1] = k.y + 5 + Math.random() * 5; confettiData[j + 2] = k.z + (Math.random() - .5) * 10;
          confettiData[j + 3] = (Math.random() - .5) * 3; confettiData[j + 4] = Math.random() * 3; confettiData[j + 5] = (Math.random() - .5) * 3;
          confettiData[j + 6] = 3 + Math.random() * 2;
        }
      }
    }

    // ------------------------------------------------ camera
    const follow = { h: 0, y: 0, fov: 62, roll: 0, orbit: 0, ready: false };
    const eye = new THREE.Vector3(), aim = new THREE.Vector3();
    function chase(k, x, y, z, dt, opts) {
      const calm = !!opts.calm, finished = k.finish !== null;
      follow.orbit = finished && !calm ? follow.orbit + dt * .45 : 0;
      const target = k.dir + (opts.lookBack ? Math.PI : 0) + follow.orbit;
      if (!follow.ready || opts.lookBack !== follow.back) { follow.h = target; follow.y = y + 2.5; follow.ready = true; follow.back = opts.lookBack; }
      follow.h = wrap(follow.h + wrap(target - follow.h) * (1 - Math.exp(-dt / .12)));
      follow.y += (y + 2.5 - follow.y) * (1 - Math.exp(-dt / .1));
      const speed = clamp(Math.abs(k.v) / 56, 0, 1), dist = (5.4 + clamp(Math.abs(k.v) / 41, 0, 1)) * (opts.distance || 1) + (finished ? 2 : 0);
      const want = calm ? 62 : 62 + 12 * speed + (k.boost > 0 ? [0, 3, 5, 9][k.boostTier] || 0 : 0);
      follow.fov += (want - follow.fov) * Math.min(1, dt * 7);
      follow.roll += ((calm || !k.drift ? 0 : k.driftDir * .045) - follow.roll) * Math.min(1, dt * 5);
      eye.set(x - Math.sin(follow.h) * dist, follow.y, z - Math.cos(follow.h) * dist);
      // The camera stays between the rails too: never inside a stand, a tunnel wall or a cliff.
      let near = k.i, best = Infinity;
      for (let o = -6; o <= 6; o++) {
        const c = (k.i + o + N) % N, n = track.nodes[c], d = (n.x - eye.x) ** 2 + (n.z - eye.z) ** 2;
        if (d < best) { best = d; near = c; }
      }
      const n = track.nodes[near], side = (eye.x - n.x) * n.rx + (eye.z - n.z) * n.rz, over = side - clamp(side, -10.6, 10.6);
      eye.x -= n.rx * over; eye.z -= n.rz * over;
      eye.y = Math.max(eye.y, n.y + 1.7);
      camera.position.copy(eye);
      camera.lookAt(aim.set(x + Math.sin(follow.h) * 4, y + 1.1, z + Math.cos(follow.h) * 4));
      if (follow.roll) camera.rotateZ(clamp(follow.roll, -.052, .052));
      const rush = calm ? 0 : clamp(k.boost * 3, 0, 1) * (.2 + .06 * k.boostTier);
      lines.material.opacity += (rush - lines.material.opacity) * Math.min(1, dt * 9);
      lines.visible = lines.material.opacity > .01;
      if (lines.visible) { lines.rotation.z = Math.floor(clock * 26) * 1.93; const wide = Math.tan(camera.fov * Math.PI / 360) / .84; lines.scale.set(wide * camera.aspect / 1.78, wide, 1); }
      if (Math.abs(camera.fov - follow.fov) > .02) { camera.fov = follow.fov; camera.updateProjectionMatrix(); }
    }

    let clock = 0;
    /* alpha: how far between the last two fixed steps; opts: calm, lookBack, distance, ghost [x,y,z,h]. */
    function sync(state, alpha, dt, opts = {}) {
      clock += dt;
      const calm = !!opts.calm;
      for (let i = 0; i < models.length; i++) {
        const k = state.karts[i], m = models[i], j = i * 4;
        if (!k) continue;
        const jump = Math.abs(k.x - prev[j]) + Math.abs(k.z - prev[j + 2]) > 6, t = jump ? 1 : alpha;
        const x = prev[j] + (k.x - prev[j]) * t, y = prev[j + 1] + (k.y - prev[j + 1]) * t, z = prev[j + 2] + (k.z - prev[j + 2]) * t;
        const h = prev[j + 3] + wrap(k.h - prev[j + 3]) * t;
        pose[j] = x; pose[j + 1] = y; pose[j + 2] = z; pose[j + 3] = h;
        const node = track.nodes[k.i], along = Math.cos(h - node.h);
        m.group.position.set(x, y, z);
        m.group.rotation.set(k.air ? clamp(-k.vy * .02, -.25, .25) : -Math.atan(node.slope) * along, h, k.air ? 0 : -Math.atan(node.bank) * along);
        m.group.visible = k.respawn <= 0 && !(k.immune > 0 && k.spin <= 0 && Math.floor(clock * 14) % 3 === 0 && !calm);
        m.update(k, dt, calm);
        const ground = k.air ? Core.groundAt(track, node.s, k.side) : y, stretch = k.emp > 0 ? .7 : 1;
        m.group.scale.setScalar(stretch);
        // The contact shadow lies on the banked road and shrinks as the kart leaves it.
        const lift = clamp((y - ground) / 6, 0, 1), dark = k.respawn > 0 ? 0 : 1 - lift * .55;
        place(shadows, i, x, ground + .1, z, -Math.atan(node.slope) * along, h + (k.lean || 0), -Math.atan(node.bank) * along, dark, 1, dark);
        place(shields, i, x, y + .8, z, clock, clock * 1.7, 0, k.shield > 0 ? 1 + Math.sin(clock * 8) * .04 : 0);

        const sn = Math.sin(h), cs = Math.cos(h), boost = k.boost > 0 && k.respawn <= 0;
        for (let side = 0; side < 2; side++) {
          const ox = side ? .34 : -.34, len = boost ? (.7 + k.boostTier * .35) * (.8 + Math.random() * .4) : 0;
          place(flames, i * 2 + side, x + ox * cs - 2.05 * sn, y + .55, z - ox * sn - 2.05 * cs, 0, h, 0, boost ? 1 : 0, boost ? 1 : 0, len);
          flames.setColorAt(i * 2 + side, SPARK[boost ? Math.max(1, k.boostTier) : 0]);
          place(cores, i * 2 + side, x + ox * cs - 2.05 * sn, y + .55, z - ox * sn - 2.05 * cs, 0, h, 0, boost ? 1 : 0, boost ? 1 : 0, len * .6);
          // Rear wheels: drift sparks by charge tier, and skid marks.
          const wx = side ? .92 : -.92, px = x + wx * cs - 1.12 * sn, pz = z - wx * sn - 1.12 * cs;
          const sliding = k.drift && !k.air && k.respawn <= 0;
          skid(i * 2 + side, px, y + .05, pz, sliding || (k.spin > 0 && !k.air));
          const tier = Core.tierOf(k.charge), color = tier === 3 ? C.setHSL((clock * 1.6 + side * .3) % 1, 1, .62) : SPARK[tier];
          const flare = sliding && tier ? (.55 + tier * .4) * (.75 + Math.random() * .5) : 0;
          place(jets, i * 2 + side, px, y + .16, pz, .42, h + (side ? .5 : -.5), clock * 9, flare ? .7 + tier * .22 : 0, flare ? .7 + tier * .22 : 0, flare);
          jets.setColorAt(i * 2 + side, color);
          if (sliding && !calm) for (let c = 0; c < 1 + tier; c++) if (Math.random() < dt * 55) {
            spawn(sparks, px, y + .18, pz, -sn * 6 + (Math.random() - .5) * 5, 1.5 + Math.random() * (1.5 + tier), -cs * 6 + (Math.random() - .5) * 5, .25 + tier * .06, color);
          }
          if (Math.abs(k.side) > HALF - .6 && !k.air && k.v > 12 && !calm && Math.random() < dt * 14) spawn(dust, px, y + .2, pz, (Math.random() - .5) * 2, 1.2, (Math.random() - .5) * 2, .55, DUSTY);
        }
      }
      const own = state.player.id * 4;
      if (models[state.player.id]) chase(state.player, pose[own], pose[own + 1], pose[own + 2], dt, opts);
      if (sky) sky.position.set(camera.position.x, 0, camera.position.z);

      for (let i = 0; i < 12; i++) {
        const b = state.bananas[i];
        if (b) place(bananas, i, b.x, b.y, b.z, 0, b.id * 1.7, b.fly > 0 ? clock * 9 : 0, 1);
        else place(bananas, i, 0, -999, 0, 0, 0, 0, 0);
      }
      for (let i = 0; i < MAX_KARTS; i++) {
        const r = state.rockets[i];
        if (r) {
          place(rockets, i, r.x, r.y + 1, r.z, 0, r.h, clock * 8, 1);
          if (Math.random() < dt * 40) spawn(dust, r.x - Math.sin(r.h) * 1.5, r.y + 1, r.z - Math.cos(r.h) * 1.5, 0, .6, 0, .4, DUSTY);
        } else place(rockets, i, 0, -999, 0, 0, 0, 0, 0);
      }
      if (boxCrystals) {
        for (let i = 0; i < track.boxes.length; i++) {
          const box = track.boxes[i], show = state.items && state.boxes[i] <= 0 ? 1 : 0, y = box.y + 1.35 + Math.sin(clock * 2.4 + i) * .16;
          place(boxCrystals, i, box.x, y, box.z, .2, clock * 1.6 + i, .15, show);
          place(boxMarks, i, box.x, y, box.z, 0, follow.h + Math.PI + Math.sin(clock * 2 + i) * .4, 0, show);
        }
        boxCrystals.instanceMatrix.needsUpdate = boxMarks.instanceMatrix.needsUpdate = true;
      }
      for (let i = 0; i < CONFETTI; i++) {
        const j = i * 7;
        if (confettiData[j + 6] <= 0) { place(confetti, i, 0, -999, 0, 0, 0, 0, 0); continue; }
        confettiData[j + 6] -= dt;
        confettiData[j + 4] = Math.max(-2.4, confettiData[j + 4] - 6 * dt);
        confettiData[j] += confettiData[j + 3] * dt; confettiData[j + 1] += confettiData[j + 4] * dt; confettiData[j + 2] += confettiData[j + 5] * dt;
        place(confetti, i, confettiData[j], confettiData[j + 1], confettiData[j + 2], clock * 5 + i, i, clock * 3, 1);
      }
      drift(sparks, dt, 14);
      drift(dust, dt, -.4);
      shadows.instanceMatrix.needsUpdate = shields.instanceMatrix.needsUpdate = flames.instanceMatrix.needsUpdate = true;
      cores.instanceMatrix.needsUpdate = jets.instanceMatrix.needsUpdate = true;
      if (jets.instanceColor) jets.instanceColor.needsUpdate = true;
      bananas.instanceMatrix.needsUpdate = rockets.instanceMatrix.needsUpdate = confetti.instanceMatrix.needsUpdate = true;
      if (flames.instanceColor) flames.instanceColor.needsUpdate = true;
      if (!calm) chevrons.offset.y = (chevrons.offset.y - dt * 2.4) % 1;
      falls.offset.y = (falls.offset.y + dt * 1.1) % 1;
      time.value = calm ? 0 : clock;
      if (drum && !calm) drum.rotation.x = clock * 1.4;
      if (foam) foam.material.opacity = calm ? .8 : .68 + Math.sin(clock * 1.7) * .2;
      if (floats && !calm) { floats.rotation.y = clock * .012; floats.position.y = Math.sin(clock * .5) * 2; }
      for (let i = 0; i < beams.length; i++) {
        if (!beams[i].userData.sweep) beams[i].rotation.y = calm ? 2 : clock * .7;
        else if (!calm) { beams[i].rotation.x = Math.sin(clock * .4 + i * 2) * .3; beams[i].rotation.z = Math.cos(clock * .33 + i) * .3; }
      }

      // The time-trial ghost.
      const g = opts.ghost;
      if (g && !ghost) { ghost = Karts.create(THREE, { kart: state.karts[0].kart, color: '#bfe6ff', ghost: true }); actors.add(ghost.group); }
      if (ghost) {
        ghost.group.visible = !!g;
        if (g) { ghost.group.position.set(g[0], g[1], g[2]); ghost.group.rotation.y = g[3]; }
      }
    }

    function stats() {
      let drawCalls = 0, triangles = 0;
      scene.traverseVisible(o => {
        if (!o.isMesh && !o.isPoints) return;
        drawCalls++;
        if (o.isPoints) return;
        const g = o.geometry, n = (g.index ? g.index.count : g.attributes.position.count) / 3;
        triangles += n * (o.isInstancedMesh ? o.count : 1);
      });
      return { drawCalls, triangles };
    }
    function resize(w, h) { size = [w, h]; camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); }
    function dispose() {
      clearWorld();
      for (const m of [...models, ...spare]) m.dispose();
      ghost?.dispose();
      for (const o of actors.children) { o.geometry?.dispose(); o.material?.dispose(); }
      chevrons.dispose(); falls.dispose(); windows.dispose(); blob.dispose(); dot.dispose(); streaks.dispose(); lines.material.dispose();
    }
    return { scene, camera, world, load, setField, snapshot, events, sync, resize, stats, dispose, get models() { return models; } };
  }

  // The lobby panels around the stage; index.html uses the same numbers.
  function layout(w, h) {
    const panel = clamp(w * .23, 272, 332), side = panel + 24, top = 56, bottom = 104;
    return { panel, left: side, top, width: Math.max(160, w - side * 2), height: Math.max(160, h - top - bottom) };
  }

  /* The paddock turntable: its own small scene, so the lobby opens at once while a track builds behind it. */
  function stage(THREE) {
    const Karts = globalThis.CircuitKarts, scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 16 / 9, .5, 200);
    scene.background = new THREE.Color('#10171c');
    scene.fog = new THREE.Fog('#10171c', 30, 70);
    scene.add(new THREE.HemisphereLight(0xfff0d8, 0x27333c, .8));
    for (const [color, power, x, y, z] of [['#ffe3b3', .7, 5, 9, 7], ['#38c6d9', .55, -8, 4, -5], ['#ff5a36', .45, 8, 3, -6]]) {
      const lamp = new THREE.DirectionalLight(color, power);
      lamp.position.set(x, y, z);
      scene.add(lamp);
    }
    const floor = Karts.bin(THREE), ring = Karts.bin(THREE), vertex = { vertexColors: true };
    floor.add(new THREE.CylinderGeometry(3.05, 3.25, .34, 48), '#232e36', [0, -.19, 0]);
    // A chequered top, in two rings of tiles.
    for (let band = 0; band < 3; band++) for (let i = 0; i < 24; i++) {
      const r0 = band * .97, r1 = r0 + .97, a0 = i / 24 * TAU, a1 = (i + 1) / 24 * TAU;
      const at = (r, a) => [Math.sin(a) * r, .002, Math.cos(a) * r];
      floor.quad(at(r0, a0), at(r1, a0), at(r1, a1), at(r0, a1), (i + band) & 1 ? '#e8ddc6' : '#2b343c');
    }
    floor.add(new THREE.TorusGeometry(3.04, .06, 6, 64), '#f4c454', [0, 0, 0], [Math.PI / 2, 0, 0]);
    floor.add(new THREE.CircleGeometry(30, 48), '#141d23', [0, -.37, 0], [-Math.PI / 2, 0, 0]);
    for (let i = 0; i < 20; i++) if (i % 4) ring.add(new THREE.RingGeometry(3.55, 3.72, 6, 1, i / 20 * TAU, .22), '#38c6d9', [0, -.34, 0], [-Math.PI / 2, 0, 0]);
    ring.add(new THREE.RingGeometry(4.05, 4.1, 64), '#ff5a36', [0, -.35, 0], [-Math.PI / 2, 0, 0]);
    const plinth = new THREE.Mesh(floor.geometry(), new THREE.MeshLambertMaterial(vertex));
    const halo = new THREE.Mesh(ring.geometry(), new THREE.MeshBasicMaterial({ ...vertex, side: THREE.DoubleSide }));
    const turn = new THREE.Group();
    scene.add(plinth, halo, turn);

    let model = null, kart = '', color = '', yaw = .7, idle = 0, size = [1440, 900];
    function show(nextKart, nextColor) {
      if (nextKart !== kart) {
        if (model) { turn.remove(model.group); model.dispose(); }
        kart = nextKart; color = nextColor;
        model = Karts.create(THREE, { kart, color });
        turn.add(model.group);
      } else if (nextColor !== color) { color = nextColor; model.setColor(color); }
    }
    const drag = dx => { yaw += dx * .011; idle = 3; };
    const racer = { v: 0, steer: 0, drift: false, driftDir: 0, air: false, trick: false, spin: 0 };
    function update(dt, calm) {
      if (idle > 0) idle -= dt; else if (!calm) yaw += dt * .35;
      turn.rotation.y = yaw;
      if (!calm) halo.rotation.y -= dt * .25;
      model?.update(racer, dt, calm);
    }

    // Everything the camera must keep clear of the panels: the plinth and the kart at any angle.
    const points = [];
    for (let i = 0; i < 32; i++) {
      const a = i / 32 * TAU;
      points.push([Math.sin(a) * 3.25, -.36, Math.cos(a) * 3.25], [Math.sin(a) * 3.1, 0, Math.cos(a) * 3.1], [Math.sin(a) * 2.45, 1.9, Math.cos(a) * 2.45]);
    }
    const v = new THREE.Vector3();
    function bounds() {
      camera.updateMatrixWorld();
      const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
      for (const p of points) {
        v.set(p[0], p[1], p[2]).project(camera);
        const x = (v.x + 1) / 2 * size[0], y = (1 - v.y) / 2 * size[1];
        box.left = Math.min(box.left, x); box.right = Math.max(box.right, x); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y);
      }
      return box;
    }
    function aim(distance) {
      const tilt = .3;
      camera.position.set(0, .6 + Math.sin(tilt) * distance, Math.cos(tilt) * distance);
      camera.lookAt(0, .6, 0);
    }
    function resize(w, h) {
      size = [w, h];
      const free = layout(w, h);
      camera.aspect = w / Math.max(1, h);
      camera.clearViewOffset();
      camera.updateProjectionMatrix();
      let near = 6, far = 160;
      for (let i = 0; i < 24; i++) {
        const mid = (near + far) / 2;
        aim(mid);
        const box = bounds();
        if (box.right - box.left > free.width * .96 || box.bottom - box.top > free.height * .9) near = mid; else far = mid;
      }
      aim(far);
      const box = bounds();
      camera.setViewOffset(w, h, (box.left + box.right) / 2 - (free.left + free.width / 2),
        (box.top + box.bottom) / 2 - (free.top + free.height / 2), w, h);
      camera.updateProjectionMatrix();
    }
    return { scene, camera, show, drag, update, resize, bounds, get model() { return model; }, get yaw() { return yaw; } };
  }

  globalThis.CircuitScene = Object.freeze({ create, stage, layout });
})();
