/* The three parks. All standing scenery is merged into one vertex-coloured mesh; moving things are a
   few meshes or instanced sets posed from the course, so the picture always matches the physics.
   setTrack() throws one track's geometry away and builds another; lights, sky and water stay and are
   only repainted. No shadow maps and no environment maps: contact shadows are instanced discs.
   Needs course.js. */
(() => {
  'use strict';
  const TAU = Math.PI * 2, PEEK = 28 * Math.PI / 180;
  const CREAM = '#ffecc0', CORAL = '#ff6f61', SUN = '#ffc93c', MINT = '#5fdcb4', WHITE = '#fffdf6', SKYBLUE = '#4ec3f7',
    PINK = '#ff7eb6', GRAPE = '#9b7bea';
  const TINTS = Object.freeze({ coral: CORAL, grape: GRAPE, pink: PINK, mint: MINT, sun: SUN });
  const deck = (checkpoint, plain, rail, ledge, alcove, buoy, lily, slope, bell) =>
    Object.freeze({ checkpoint, deck: plain, rail, ledge, alcove, buoy, lily, slope, bell });
  // Water colours are linear shader values; `neon` paints lamp reflections, `cloud` turns it into a cloud sea.
  const THEMES = Object.freeze({
    summer: {
      fog: ['#bfe9ff', 70, 230], sky: ['#d8f4ff', '#2f8fe8'], hemi: ['#dff4ff', '#5aa9b0', 0.72], sun: ['#fff1cf', 0.66], ambient: 0.1,
      deck: deck(MINT, CREAM, CORAL, '#bfeaf5', MINT, '#ff9f43', '#54c96b', '#ffe29a', '#ffd966'),
      stripe: WHITE, pier: SKYBLUE, foam: WHITE, flags: [CORAL, SUN, MINT, SKYBLUE, PINK],
      crowd: [CORAL, SUN, MINT, SKYBLUE, PINK, GRAPE, WHITE], stands: ['#e8f6ff', '#ffd9c7'], roofs: [SKYBLUE, CORAL],
      water: { deep: [0.04, 0.55, 0.66], shallow: [0.20, 0.82, 0.84], glint: [0.35, 0.45, 0.45], far: [0.75, 0.91, 1.0], neon: 0, cloud: 0 },
    },
    neon: {
      fog: ['#3a2560', 60, 215], sky: ['#8a4590', '#121240'], hemi: ['#c4b0ff', '#4a2450', 0.66], sun: ['#ffb070', 0.55], ambient: 0.2,
      deck: deck('#d98a2b', '#b3262f', '#ff3d9a', '#9e1f2b', '#c2386f', '#ff9f2e', '#d6417f', '#b8323a', '#ffbe3d'),
      stripe: '#ffd27a', pier: '#3a2460', foam: '#ff4fb0', flags: ['#ff2fa8', '#ffb02e'],
      crowd: ['#ff4fb0', '#ffb02e', '#5ce1ff', '#b98cff', '#ffe9c0'], stands: ['#3a2350', '#4d2746'], roofs: ['#ff2fa8', '#ffb02e'],
      water: { deep: [0.012, 0.012, 0.035], shallow: [0.06, 0.04, 0.12], glint: [0.16, 0.10, 0.28], far: [0.20, 0.13, 0.34], neon: 1, cloud: 0 },
    },
    storm: {
      fog: ['#4a3578', 65, 240], sky: ['#9a7cc8', '#150c3a'], hemi: ['#d8c8ff', '#5a4a7a', 0.72], sun: ['#ffe6b0', 0.52], ambient: 0.14,
      deck: deck('#d6cfe8', '#efeaf2', '#c99a3b', '#e2dbec', '#d8c795', '#c99a3b', '#d6cfe8', '#e8e0d6', '#e2b957'),
      stripe: '#c99a3b', pier: '#cbc2dc', foam: '#c99a3b', flags: ['#ffe9a8', '#b9a2ff', '#7fe3ff'],
      crowd: null, stands: null, roofs: null,
      water: { deep: [0.27, 0.19, 0.47], shallow: [0.80, 0.74, 0.96], glint: [0, 0, 0], far: [0.47, 0.36, 0.68], neon: 0, cloud: 1 },
    },
  });
  const FLASH_EVERY = 7.3;

  function create(canvas, options = {}) {
    const THREE = options.THREE || globalThis.THREE;
    if (!THREE) return null;
    const renderer = options.renderer || new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    let dpr = Math.min(globalThis.devicePixelRatio || 1, 1.5), calm = !!options.reducedMotion;
    renderer.setPixelRatio(dpr);
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog('#bfe9ff', 70, 230);
    const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.2, 700);
    const hemisphere = new THREE.HemisphereLight('#dff4ff', '#5aa9b0', 0.72);
    scene.add(hemisphere);
    const sun = new THREE.DirectionalLight('#fff1cf', 0.66);
    sun.position.set(-18, 30, -12);
    scene.add(sun);
    const ambient = new THREE.AmbientLight('#ffffff', 0.1);
    scene.add(ambient);

    // ------------------------------------------------------------ building blocks
    const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), turn = new THREE.Quaternion(),
      size = new THREE.Vector3(), euler = new THREE.Euler(), colour = new THREE.Color();
    function place(x, y, z, w = 1, h = 1, d = 1, rx = 0, ry = 0, rz = 0) {
      return matrix.compose(position.set(x, y, z), turn.setFromEuler(euler.set(rx, ry, rz)), size.set(w, h, d));
    }
    const flat = geometry => (geometry.index ? geometry.toNonIndexed() : geometry);
    const BOX = flat(new THREE.BoxGeometry(1, 1, 1));
    const DRUM = flat(new THREE.CylinderGeometry(0.5, 0.5, 1, 24));
    const BALL = flat(new THREE.SphereGeometry(0.5, 16, 12));
    const CONE = flat(new THREE.ConeGeometry(0.5, 1, 12));

    // Collects shapes into one geometry with a colour per vertex.
    function mould() {
      const points = [], normals = [], colours = [], v = new THREE.Vector3(), n = new THREE.Vector3(), normalMatrix = new THREE.Matrix3();
      return {
        add(geometry, at, tint, lift) {
          const p = geometry.attributes.position, q = geometry.attributes.normal;
          normalMatrix.getNormalMatrix(at);
          colour.set(tint);
          for (let i = 0; i < p.count; i++) {
            v.fromBufferAttribute(p, i).applyMatrix4(at);
            n.fromBufferAttribute(q, i).applyMatrix3(normalMatrix).normalize();
            if (lift) v.y += lift(v.z);
            points.push(v.x, v.y, v.z);
            normals.push(n.x, n.y, n.z);
            colours.push(colour.r, colour.g, colour.b);
          }
          return this;
        },
        box(x, y, z, w, h, d, tint, rx, ry, rz) { return this.add(BOX, place(x, y, z, w, h, d, rx, ry, rz), tint); },
        build() {
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
          geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
          geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
          return geometry;
        },
      };
    }
    const paint = new THREE.MeshLambertMaterial({ vertexColors: true });
    const gloss = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 60, specular: '#555555' });
    // Everything that belongs to one track goes into its group; only these four outlive it.
    const shared = new Set([BOX, DRUM, BALL, CONE, paint, gloss]);
    let group = null;
    const mesh = (shape, material = paint) => {
      const m = new THREE.Mesh(shape.build(), material);
      group.add(m);
      return m;
    };
    function instances(geometry, material, count) {
      const m = new THREE.InstancedMesh(geometry, material, count);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      group.add(m);
      return m;
    }

    // ------------------------------------------------------------ sky and water, repainted per theme
    const dome = new THREE.SphereGeometry(500, 24, 12);
    dome.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(dome.attributes.position.count * 3), 3));
    const sky = new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    sky.renderOrder = -1;
    scene.add(sky);

    const ripples = Array.from({ length: 8 }, () => new THREE.Vector3(0, 0, -99));
    const uniforms = { uTime: { value: 0 }, uRipples: { value: ripples }, uDeep: { value: new THREE.Vector3() },
      uShallow: { value: new THREE.Vector3() }, uGlint: { value: new THREE.Vector3() }, uFar: { value: new THREE.Vector3() },
      uNeon: { value: 0 }, uCloud: { value: 0 } };
    const water = new THREE.Mesh(new THREE.PlaneGeometry(240, 460, 60, 130), new THREE.ShaderMaterial({
      uniforms,
      vertexShader: [
        'uniform float uTime; varying vec3 vAt; varying float vWave;',
        'void main() {',
        '  vec4 at = modelMatrix * vec4(position, 1.0);',
        '  float wave = sin(at.x * 0.55 + uTime * 1.6) * 0.07 + sin(at.z * 0.42 - uTime * 1.2 + at.x * 0.2) * 0.08;',
        '  at.y += wave; vWave = wave; vAt = at.xyz;',
        '  gl_Position = projectionMatrix * viewMatrix * at;',
        '}'].join('\n'),
      fragmentShader: [
        'uniform float uTime, uNeon, uCloud; uniform vec3 uRipples[8], uDeep, uShallow, uGlint, uFar; varying vec3 vAt; varying float vWave;',
        'void main() {',
        '  vec3 water = mix(uDeep, uShallow, clamp(vWave * 3.5 + 0.5, 0.0, 1.0));',
        '  if (uCloud > 0.5) {',
        '    float c = sin(vAt.x * 0.21 + sin(vAt.z * 0.17 + uTime * 0.25) * 2.2) + sin(vAt.z * 0.19 - uTime * 0.18 + sin(vAt.x * 0.13) * 2.6);',
        '    water = mix(uDeep, uShallow, smoothstep(-1.1, 1.6, c + vWave * 2.0));',
        '  }',
        '  float a = sin(vAt.x * 1.3 + sin(vAt.z * 0.7 + uTime) * 1.6 + uTime * 0.7);',
        '  float b = sin(vAt.z * 1.1 + sin(vAt.x * 0.9 - uTime * 0.8) * 1.6);',
        '  water += uGlint * smoothstep(0.86, 1.0, 1.0 - abs(a + b) * 0.5);',
        '  if (uNeon > 0.5) {',
        '    float streak = smoothstep(0.72, 1.0, sin(vAt.x * 0.8 + sin(vAt.z * 0.31 + uTime * 0.9) * 0.7));',
        '    float dash = 0.55 + 0.45 * sin(vAt.z * 2.1 + sin(vAt.x * 1.7) * 2.0 + uTime * 2.0);',
        '    vec3 lamp = sin(vAt.x * 0.4 + vAt.z * 0.045) > 0.0 ? vec3(1.0, 0.15, 0.62) : vec3(1.0, 0.66, 0.16);',
        '    water += lamp * streak * dash * 0.7;',
        '  }',
        '  for (int i = 0; i < 8; i++) {',
        '    float age = uTime - uRipples[i].z;',
        '    if (age < 0.0 || age > 1.8) continue;',
        '    float ring = abs(distance(vAt.xz, uRipples[i].xy) - age * 3.2);',
        '    water = mix(water, vec3(1.0), (1.0 - smoothstep(0.0, 0.35, ring)) * (1.0 - age / 1.8));',
        '  }',
        '  float far = smoothstep(70.0, 230.0, distance(vAt, cameraPosition));',
        '  gl_FragColor = vec4(mix(water, uFar, far), 1.0);',
        '}'].join('\n'),
    }));
    water.rotation.x = -Math.PI / 2;
    water.position.set(0, -1.2, 115);
    scene.add(water);

    function repaint(theme) {
      scene.fog.color.set(theme.fog[0]);
      scene.fog.near = theme.fog[1];
      scene.fog.far = theme.fog[2];
      hemisphere.color.set(theme.hemi[0]);
      hemisphere.groundColor.set(theme.hemi[1]);
      hemisphere.intensity = theme.hemi[2];
      sun.color.set(theme.sun[0]);
      sun.intensity = theme.sun[1];
      ambient.intensity = theme.ambient;
      sky.material.color.setScalar(1);
      const low = new THREE.Color(theme.sky[0]), high = new THREE.Color(theme.sky[1]), shades = dome.attributes.color;
      for (let i = 0; i < dome.attributes.position.count; i++) {
        colour.copy(low).lerp(high, Math.pow(Math.max(0, dome.attributes.position.getY(i) / 500), 0.6));
        shades.setXYZ(i, colour.r, colour.g, colour.b);
      }
      shades.needsUpdate = true;
      const w = theme.water;
      for (const [name, value] of [['uDeep', w.deep], ['uShallow', w.shallow], ['uGlint', w.glint], ['uFar', w.far]]) uniforms[name].value.fromArray(value);
      uniforms.uNeon.value = w.neon;
      uniforms.uCloud.value = w.cloud;
    }

    // ------------------------------------------------------------ one track
    let C = null, theme = null, clock = 0, wallClock = 0, ring = 0;
    function build() {
    // ------------------------------------------------------------ standing scenery
    const world = mould();
    for (const s of C.SOLIDS) {
      const w = s.x1 - s.x0, d = s.z1 - s.z0, x = (s.x0 + s.x1) / 2, z = (s.z0 + s.z1) / 2, sloped = s.y !== s.y1;
      const tint = theme.deck[s.kind] || theme.deck.deck;
      const lift = sloped ? at => C.rampY(at) : null, base = sloped ? 0 : s.y;
      world.add(BOX, place(x, base - 0.25, z, w, 0.5, d), tint, lift);
      // Stripes mark every edge.
      for (const edge of [s.x0 + 0.12, s.x1 - 0.12]) world.add(BOX, place(edge, base + 0.005, z, 0.16, 0.03, d), theme.stripe, lift);
      if (!sloped) for (const edge of [s.z0 + 0.1, s.z1 - 0.1]) world.box(x, s.y + 0.006, edge, w, 0.03, 0.14, theme.stripe);
      // Piers down into the pool, and a skirt of foam where they meet it.
      for (let pz = s.z0 + 0.5; pz < s.z1; pz += 6) {
        const top = (sloped ? C.rampY(pz) : s.y) - 0.45, bottom = C.WATER_Y - 0.8;
        for (const px of w > 3 ? [s.x0 + 0.6, s.x1 - 0.6] : [x]) {
          world.add(DRUM, place(px, (top + bottom) / 2, pz, 0.55, top - bottom, 0.55), theme.pier);
          world.add(DRUM, place(px, C.WATER_Y + 0.06, pz, 1.05, 0.08, 1.05), theme.foam);
        }
      }
    }
    // Booster chevrons up the middle of the hill.
    const tilt = -Math.atan(C.HILL.slope);
    for (let z = C.HILL.z0 + 2; z < C.HILL.z1 - 1; z += 2.4) for (const side of [-1, 1])
      world.box(side * 0.42, C.rampY(z) + 0.05, z, 1, 0.04, 0.3, '#22c9e8', tilt, side * 0.55, 0);
    // Stage gates: the posts stand clear of the camera, the banner rides high.
    for (const [z, y, name] of C.GATES) {
      const tint = TINTS[name];
      for (const x of [-7.4, 8]) {
        world.add(DRUM, place(x, y + 1.9, z, 0.5, 6.2, 0.5), tint);
        world.add(BALL, place(x, y + 5.2, z, 0.9, 0.9, 0.9), SUN);
      }
      for (let i = 0; i < 14; i++) world.box(-6.8 + i * 1.1, y + 4.7, z, 1.1, 0.55, 0.2, i % 2 ? WHITE : tint);
    }
    // Boxing wall, with a socket for every glove.
    for (const { z0, z1 } of C.WALLS) {
      world.box(-3.75, 0.4, (z0 + z1) / 2, 0.7, 3.4, z1 - z0, '#3b4a8c');
      for (let z = z0 + 0.5; z < z1; z += 2.5) world.box(-3.38, 1.75, z, 0.08, 0.35, 1.2, SUN);
    }
    for (const o of C.KIND.glove) {
      world.add(DRUM, place(-3.36, o.y + 0.85, o.z, 1.3, 0.12, 1.3, 0, 0, Math.PI / 2), WHITE);
      if (!C.WALLS.some(w => o.z >= w.z0 && o.z <= w.z1)) world.box(-3.75, o.y + 0.7, o.z, 0.7, 2, 1.6, '#c99a3b');
    }
    for (const b of C.BUTTONS) {
      world.add(DRUM, place(b.x, b.y + 0.45, b.z, 0.22, 0.9, 0.22), '#4a4a55');
      world.add(DRUM, place(b.x, b.y + 0.9, b.z, 0.55, 0.1, 0.55), SUN);
    }
    // Low things overhead: the rainbow limbo arch, tunnels, and open-ribbed beams you can see through.
    for (const o of C.OVERHEADS) {
      const x = (o.x0 + o.x1) / 2, w = o.x1 - o.x0;
      if (o.kind === 'arch') {
        const bands = ['#ff5d5d', '#ff9f43', '#ffd93d', '#5fd068', '#4ec3f7', '#9b7bea'], h = (o.top - o.clear) / bands.length;
        bands.forEach((tint, i) => world.box(0, o.clear + h * (i + 0.5), (o.z0 + o.z1) / 2, w, h, o.z1 - o.z0, tint));
        for (const px of [o.x0, o.x1]) world.add(DRUM, place(px, o.top / 2, (o.z0 + o.z1) / 2, 0.7, o.top, 0.7), PINK);
      } else if (o.kind === 'tunnel') {
        for (let z = o.z0 + 0.25, i = 0; z < o.z1; z += 1, i++) {   // ribs with gaps, to see who is inside
          const y = C.overheadBase(o, z), tint = i % 2 ? PINK : SKYBLUE;
          world.box(x, y + (o.clear + o.top) / 2, z, w + 0.3, o.top - o.clear, 0.5, tint, tilt);
          for (const side of [o.x0, o.x1]) world.box(side, y + o.clear / 2, z, 0.18, o.clear, 0.5, tint);
        }
      } else {
        for (let z = o.z0 + 0.2, i = 0; z < o.z1; z += 0.9, i++) {
          const y = C.overheadBase(o, z);
          world.box(x, y + o.clear + 0.14, z, w, 0.28, 0.4, i % 2 ? '#c99a3b' : '#7b5fc4');
          for (const side of [o.x0, o.x1]) world.box(side, y + o.top / 2, z, 0.16, o.top, 0.16, '#c99a3b');
        }
      }
    }
    for (const g of C.SHUTTERS) for (const side of [g.x0, g.x1])
      world.add(DRUM, place(side, g.y + g.top / 2, (g.z0 + g.z1) / 2, 0.45, g.top, 0.45), '#c99a3b');
    // The rope, the bell tower, and a finish stripe.
    const rope = C.KIND.rope;
    if (rope) {
      world.add(DRUM, place(rope.x, (rope.y0 + C.BELL_Y + 3) / 2, rope.z, 0.14, C.BELL_Y + 3 - rope.y0, 0.14), '#d9a066');
      world.add(BALL, place(rope.x, rope.y0 + 0.2, rope.z, 0.5, 0.5, 0.5), CORAL);
    }
    const bell = C.FINISH.bell;
    for (const x of [-3.2, 3.2]) world.add(DRUM, place(x, C.BELL_Y + 2.3, bell.z, 0.45, 4.6, 0.45), CORAL);
    world.box(0, C.BELL_Y + 4.6, bell.z, 7, 0.45, 0.6, CORAL);
    for (let i = 0; i < 10; i++) world.box(-2.25 + i * 0.5, C.BELL_Y + 0.02, C.FINISH.z, 0.5, 0.03, 0.5, i % 2 ? '#222222' : WHITE);
    // Bleachers with a blocky crowd along both banks (the night market's stalls, after dark).
    const shirts = theme.crowd;
    if (shirts) for (const side of [-1, 1]) for (let z = 6; z < C.LENGTH + 2; z += 34) {
      for (let row = 0; row < 3; row++) {
        const x = side * (17 + row * 1.7), y = C.WATER_Y + 0.8 + row * 1.1;
        world.box(x, y - 0.55, z + 11, 1.8, 1.1, 22, theme.stands[row % 2]);
        for (let i = 0; i < 16; i++) {
          const h = C.hash(row * 31 + z, i + (side > 0 ? 99 : 0));
          if (h % 5 === 0) continue;
          const pz = z + 1 + i * 1.3, tall = 0.6 + (h >>> 8) % 3 * 0.08;
          world.box(x, y + tall / 2, pz, 0.55, tall, 0.65, shirts[(h >>> 4) % shirts.length]);
          world.box(x, y + tall + 0.24, pz, 0.44, 0.44, 0.44, '#ffc796');
        }
      }
      world.add(CONE, place(side * 23, C.WATER_Y + 6.5, z + 11, 7, 2.4, 7), theme.roofs[side > 0 ? 1 : 0]);
      world.add(DRUM, place(side * 23, C.WATER_Y + 2.8, z + 11, 0.4, 5.6, 0.4), WHITE);
    }
    if (C.theme === 'storm') {
      // Floating marble islets on brass-capped roots, out over the cloud sea.
      for (let i = 0; i < 18; i++) {
        const h = C.hash(23, i), x = (i % 2 ? 1 : -1) * (19 + h % 16), z = 8 + i * 15, y = 1 + (h >>> 8) % 14, wide = 4 + (h >>> 12) % 4;
        world.add(DRUM, place(x, y, z, wide, 0.6, wide), '#e6e0ef');
        world.add(CONE, place(x, y - 2.2, z, wide * 0.9, 3.8, wide * 0.9, Math.PI, 0, 0), '#6c5799');
        world.add(CONE, place(x, y + 1.6, z, 0.7, 2.6, 0.7), '#c99a3b');
      }
    } else {
      // Stripy floating toys (lotus lamps at night), and fat clouds in daylight.
      for (let i = 0; i < 26; i++) {
        const h = C.hash(7, i), x = (i % 2 ? 1 : -1) * (10 + h % 5), z = 4 + i * 9, tint = shirts[h % (shirts.length - 1)];
        for (let k = 0; k < 10; k++) {
          const a = k / 10 * TAU;
          world.add(BALL, place(x + Math.cos(a) * 0.9, C.WATER_Y + 0.15, z + Math.sin(a) * 0.9, 0.7, 0.55, 0.7), k % 2 ? WHITE : tint);
        }
      }
      if (C.theme === 'summer') for (let i = 0; i < 14; i++) {
        const h = C.hash(11, i), x = (i % 2 ? 1 : -1) * (48 + h % 30), y = 26 + (h >>> 8) % 18, z = -40 + i * 26;
        for (let k = 0; k < 4; k++) world.add(BALL, place(x + k * 3.4 - 5, y + (k % 2) * 1.6, z, 8, 4.6, 6), WHITE);
      }
    }
    // Star rifts: jagged glowing tears high in the storm sky, one mesh, untouched by fog.
    if (C.theme === 'storm') {
      const rifts = mould();
      for (let i = 0; i < 7; i++) {
        let x = (i % 2 ? 1 : -1) * (55 + i * 9), y = 48 + i * 7 % 30, z = 30 + i * 48;
        for (let k = 0; k < 6; k++) {
          const lean = (C.hash(31, i * 9 + k) % 100 / 100 - 0.5) * 1.6;
          rifts.box(x, y, z, 0.7, 7, 0.7, k % 2 ? '#ffffff' : '#9fd8ff', 0, 0, lean);
          x -= Math.sin(lean) * 6; y -= Math.cos(lean) * 6;
        }
      }
      for (let i = 0; i < 160; i++) {
        const a = C.hash(41, i) % 628 / 100, up = 22 + C.hash(43, i) % 90, far = 130 + C.hash(47, i) % 60;
        rifts.box(Math.cos(a) * far, up, 120 + Math.sin(a) * far, 0.6, 0.6, 0.6, i % 3 ? '#ffffff' : '#ffe9a8', 0.7, 0.7, 0);
      }
      mesh(rifts, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
    }
    mesh(world).matrixAutoUpdate = false;

    // ------------------------------------------------------------ bunting
    const FLAGS = Math.max(220, Math.ceil(C.LENGTH / 2.15) * 2 + 4);
    let flag, cloth;
    if (C.theme === 'summer') {
      flag = new THREE.BufferGeometry();
      flag.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.32, 0, 0, 0.32, 0, -0.62, 0], 3));
      flag.computeVertexNormals();
      cloth = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, emissive: '#333333' });
    } else {                                                   // glowing paper lanterns, or crystals
      flag = C.theme === 'neon' ? new THREE.SphereGeometry(0.42, 10, 8).scale(1, 1.25, 1) : new THREE.OctahedronGeometry(0.34).scale(1, 1.8, 1);
      cloth = new THREE.MeshBasicMaterial();
    }
    const bunting = instances(flag, cloth, FLAGS);
    const flags = Array.from({ length: FLAGS }, (_, i) => {
      const side = i % 2 ? 1 : -1, z = Math.floor(i / 2) * 2.15, sag = Math.sin((z % 17.2) / 17.2 * Math.PI) * 1.1;
      const lift = C.theme === 'storm' ? C.floor(0, z, 0, Infinity) : -Infinity;
      return { x: side * 14, y: 7.6 - sag + (lift > 0 ? lift : 0), z };
    });
    flags.forEach((_, i) => bunting.setColorAt(i, colour.set(theme.flags[i % theme.flags.length])));

    // ------------------------------------------------------------ moving things
    const spinners = [];
    for (const o of [...C.KIND.turntable, ...C.KIND.carousel]) {
      const disc = mould(), cake = o.type === 'turntable';
      const night = C.theme === 'neon';
      disc.add(DRUM, place(0, -0.09, 0, o.r * 2, 0.2, o.r * 2), night ? '#ffb02e' : cake ? '#eaa64a' : GRAPE);
      disc.add(DRUM, place(0, 0.015, 0, o.r * 1.8, 0.03, o.r * 1.8), night ? '#a8202c' : cake ? '#ffd27a' : WHITE);
      for (let k = 0; k < 12; k++) {
        const a = k / 12 * TAU, reach = cake ? o.r * (0.25 + k * 0.05) : o.r * 0.55;
        disc.box(Math.cos(a) * reach, 0.036, Math.sin(a) * reach, cake ? 1.2 : o.r * 0.75, 0.012, cake ? 0.42 : 0.5,
          cake ? '#b5651d' : k % 2 ? CORAL : SUN, 0, cake ? -a - Math.PI / 2 : -a, 0);
      }
      if (cake) disc.box(1.6, 0.06, 0.9, 0.9, 0.08, 0.9, '#fff27a', 0, 0.6, 0);
      const m = mesh(disc);
      m.position.set(o.x, o.y, o.z);
      spinners.push({ o, mesh: m });
    }
    const arms = C.KIND.sweeper.map(o => {
      const arm = mould(), mid = (o.lo + o.hi) / 2, thick = o.hi - o.lo, tint = o.lo > 1 ? MINT : CORAL;
      arm.add(DRUM, place(0, o.hi / 2, 0, 0.5, o.hi, 0.5), SUN);
      for (let k = 0; k < 6; k++) {
        const len = (o.len - 0.3) / 6;
        arm.box(0.3 + len * (k + 0.5), mid, 0, len, thick * 0.82, 0.3, k % 2 ? WHITE : tint);
      }
      arm.add(BALL, place(o.len, mid, 0, 0.55, thick, 0.55), tint);
      const m = mesh(arm, gloss);
      m.position.set(o.x, o.y, o.z);
      return { o, mesh: m };
    });

    const fist = mould()
      .add(BALL, place(-0.45, 0, 0, 1.15, 1.25, 1.15), '#e8313a')
      .add(BALL, place(-0.35, 0.4, 0.3, 0.55, 0.55, 0.55), '#e8313a')
      .add(DRUM, place(-1.05, 0, 0, 0.75, 0.35, 0.75, 0, 0, Math.PI / 2), WHITE).build();
    const gloves = instances(fist, gloss, C.KIND.glove.length);
    const springs = instances(BOX, new THREE.MeshLambertMaterial({ color: '#c9d2e3' }), C.KIND.glove.length);
    const warnings = instances(new THREE.RingGeometry(0.72, 0.95, 24), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), C.KIND.glove.length);
    C.KIND.glove.forEach((_, i) => warnings.setColorAt(i, colour.set('#777777')));
    const buttons = instances(mould().add(DRUM, place(0, 0, 0, 0.46, 0.2, 0.46), '#ffffff').build(), gloss, C.BUTTONS.length);
    C.BUTTONS.forEach((_, i) => buttons.setColorAt(i, colour.set('#ff2d3c')));

    const giant = mould().add(BALL, place(0, 0, 0, 2, 2, 2), '#f0303c');
    giant.add(DRUM, place(0, 0, 0, 2.02, 0.22, 2.02), WHITE);
    const balls = instances(giant.build(), gloss, C.KIND.ball.length);
    function melon(cracked) {
      const m = mould().add(BALL, place(0, 0, 0, 2, 2, 2), cracked ? '#8fd14f' : '#3ea544');
      for (let k = 0; k < 5; k++) m.add(DRUM, place(-0.8 + k * 0.4, 0, 0, 2.03 * Math.sin(Math.acos((-0.8 + k * 0.4))), 0.09, 2.03 * Math.sin(Math.acos((-0.8 + k * 0.4))), 0, 0, Math.PI / 2), '#1d6b31');
      if (cracked) for (let k = 0; k < 7; k++) {
        const a = k / 7 * TAU;
        m.box(Math.sin(a) * 0.35, Math.cos(a) * 0.45 + 0.1, -0.93, 0.2, 0.55, 0.16, '#ff4d6d', 0, 0, a * 2.3);
        m.box(0, Math.cos(a) * 1.0, Math.sin(a) * 1.0, 0.3, 0.45, 0.2, '#ff4d6d', a, 0, 0.6);
      }
      return m.build();
    }
    const melons = instances(melon(false), paint, 40), cracked = instances(melon(true), paint, 24);
    const column = instances(DRUM, new THREE.MeshPhongMaterial({ color: '#8fe9ff', transparent: true, opacity: 0.66 }), C.KIND.geyser.length);
    const pads = instances(mould().add(DRUM, place(0, -0.12, 0, 1, 0.24, 1), SUN).add(DRUM, place(0, 0.005, 0, 0.7, 0.02, 0.7), CORAL).build(),
      paint, C.KIND.geyser.length);
    // Fading pads: a marble disc that shrinks, and a rim that stays put so its place is never a guess.
    const fading = C.KIND.pad.length ? instances(mould().add(DRUM, place(0, -0.14, 0, 1, 0.28, 1), '#efeaf2')
      .add(DRUM, place(0, 0.005, 0, 0.45, 0.02, 0.45), '#c99a3b').build(), paint, C.KIND.pad.length) : null;
    const rims = fading ? instances(new THREE.RingGeometry(0.44, 0.5, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), C.KIND.pad.length) : null;
    C.KIND.pad.forEach((_, i) => rims.setColorAt(i, colour.set('#c99a3b')));
    const shutters = C.SHUTTERS.length ? instances(mould().box(0, 0, 0, 1, 1, 1, '#ffffff').build(), gloss, C.SHUTTERS.length) : null;
    C.SHUTTERS.forEach((_, i) => shutters.setColorAt(i, colour.set('#b03a68')));

    const chime = mould()
      .add(DRUM, place(0, -0.5, 0, 1.5, 0.8, 1.5), '#ffc21a')
      .add(BALL, place(0, -0.15, 0, 1.45, 1.5, 1.45), '#ffd23f')
      .add(DRUM, place(0, -0.93, 0, 1.95, 0.18, 1.95), '#ffb000')
      .add(BALL, place(0, -1.15, 0, 0.45, 0.45, 0.45), '#7a4b00')
      .add(DRUM, place(0, 0.75, 0, 0.14, 0.7, 0.14), '#7a4b00');
    const goldBell = mesh(chime, new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 100, specular: '#fff6c0', emissive: '#4a3200' }));
    goldBell.position.set(bell.x, C.BELL_Y + 3.5, bell.z);

    const SHADOWS = 72;
    const shade = new THREE.CircleGeometry(0.5, 20);
    shade.rotateX(-Math.PI / 2);
    const shadows = instances(shade, new THREE.MeshBasicMaterial({ color: '#06303a', transparent: true, opacity: 0.3, depthWrite: false }), SHADOWS);
    let shaded = 0;
    function shadow(x, y, z, wide) {
      const floor = C.floor(x, z, clock, y + 0.4);
      if (shaded >= SHADOWS || floor === -Infinity) return;
      const s = wide * Math.max(0.35, 1 - (y - floor) * 0.14);
      shadows.setMatrixAt(shaded++, place(x, floor + 0.05, z, s, 1, s));
    }

    // ------------------------------------------------------------ per frame
    function pose(t, seed, state) {
      clock = t;
      for (const { o, mesh: m } of spinners) m.rotation.y = -o.omega * t;
      for (const { o, mesh: m } of arms) m.rotation.y = -(o.omega * t + C.unit(seed, o.share ?? o.i) * TAU + o.phase);
      for (let i = 0; i < C.KIND.glove.length; i++) {
        const o = C.KIND.glove[i], g = C.glove(o, t, seed, state), tip = g.tip;
        gloves.setMatrixAt(i, place(tip, o.y + 0.85, o.z));
        const length = Math.max(0.05, tip - 1.1 - o.x);
        springs.setMatrixAt(i, place(o.x + length / 2, o.y + 0.85, o.z, length, 0.28, 0.28, t * 2));
        const beat = 1 + g.glow * 0.35;
        warnings.setMatrixAt(i, place(-3.27, o.y + 0.85, o.z, beat, beat, 1, 0, Math.PI / 2, 0));
        warnings.setColorAt(i, g.stopped ? colour.set('#38d9a9') : colour.setRGB(0.45 + g.glow * 0.55, 0.45 - g.glow * 0.25, 0.45 - g.glow * 0.4));
      }
      for (let i = 0; i < C.BUTTONS.length; i++) {
        const b = C.BUTTONS[i], stop = state?.stops[i], down = !!stop && t >= stop.from && t < stop.until;
        buttons.setMatrixAt(i, place(b.x, b.y + (down ? 0.96 : 1.04), b.z));
        buttons.setColorAt(i, colour.set(down ? '#38d9a9' : '#ff2d3c'));
      }
      for (let i = 0; i < C.KIND.ball.length; i++) {
        const b = C.ballAt(C.KIND.ball[i], t), wobble = Math.sin(t * 5 + i) * 0.025;
        balls.setMatrixAt(i, place(b.x, b.y, b.z, b.r * (1 + wobble), b.r * (1 - wobble), b.r * (1 + wobble), 0, t * 0.3 + i, 0));
      }
      // Melons, without building a list: the same waves the physics walks.
      const m = C.KIND.melons, life = (m.z1 - m.z0) / m.speed;
      let whole = 0, split = 0;
      for (let wave = Math.floor((t - life) / m.period); wave * m.period <= t; wave++) {
        const z = m.z1 - m.speed * (t - wave * m.period);
        if (z < m.z0 || z > m.z1) continue;
        for (const lane of C.melonLanes(seed, wave)) {
          if (state?.burst[C.melonId(wave, lane)]) continue;
          const x = C.LANES[lane], roof = C.clearance(x, z) < 1 ? 1.3 : 0, y = C.rampY(z) + m.r + roof;
          const at = place(x, y, z, m.r, m.r, m.r, -t * m.speed / m.r, 0, 0);
          if (C.cracked(seed, wave, lane)) { if (split < 24) cracked.setMatrixAt(split++, at); }
          else if (whole < 40) melons.setMatrixAt(whole++, at);
          shadow(x, y - m.r, z, 1.5);
        }
      }
      melons.count = whole;
      cracked.count = split;
      for (let i = 0; i < C.KIND.geyser.length; i++) {
        const o = C.KIND.geyser[i], top = C.geyserTop(o, t), height = top - C.WATER_Y;
        column.setMatrixAt(i, place(o.x, C.WATER_Y + height / 2 - 0.1, o.z, o.r * 1.3, height - 0.2, o.r * 1.3, 0, t * 3, 0));
        pads.setMatrixAt(i, place(o.x, top, o.z, o.r * 2, 1, o.r * 2));
      }
      for (let i = 0; i < C.KIND.pad.length; i++) {
        const o = C.KIND.pad[i], r = C.padRadius(o, t), warn = C.padWarns(o, t);
        fading.setMatrixAt(i, place(o.x, o.y, o.z, Math.max(0.001, r * 2), r > 0 ? 1 : 0.001, Math.max(0.001, r * 2)));
        rims.setMatrixAt(i, place(o.x, o.y + 0.03, o.z, o.r * 2, 1, o.r * 2));
        rims.setColorAt(i, colour.set(warn ? (calm || Math.floor(t * 8) % 2 ? '#ff2d5e' : '#ffffff') : r < o.r ? '#6a4fa8' : '#c99a3b'));
      }
      for (let i = 0; i < C.SHUTTERS.length; i++) {
        const g = C.SHUTTERS[i], open = C.gateOpen(g, t, state), closing = open && state.stops[g.button].until - t < 0.7;
        const h = open ? 0.25 : 2.5;
        shutters.setMatrixAt(i, place((g.x0 + g.x1) / 2, g.y + 2.6 - h / 2, (g.z0 + g.z1) / 2, g.x1 - g.x0 - 0.4, h, g.z1 - g.z0));
        shutters.setColorAt(i, colour.set(!open ? '#b03a68' : closing && Math.floor(t * 8) % 2 ? '#ffc21a' : '#38d9a9'));
      }
      for (let i = 0; i < FLAGS; i++) {
        const f = flags[i];
        bunting.setMatrixAt(i, place(f.x, f.y, f.z, 1, 1, 1, 0, 0, calm ? 0 : Math.sin(wallClock * 3 + i * 0.7) * 0.35));
      }
    }

    const moving = [gloves, springs, warnings, buttons, balls, melons, cracked, column, pads, fading, rims, shutters, bunting, shadows].filter(Boolean);
    const tinted = [warnings, buttons, rims, shutters].filter(Boolean);
    return {
      goldBell,
      frame(t, seed, state, people) {
        shaded = 0;
        pose(t, seed, state);
        if (people) for (let i = 0; i < people.length; i++) shadow(people[i].x, people[i].y, people[i].z, 1.05);
        shadows.count = shaded;
        goldBell.rotation.x = Math.sin(wallClock * 8) * ring * 0.7;
        for (const m of moving) m.instanceMatrix.needsUpdate = true;
        for (const m of tinted) if (m.instanceColor) m.instanceColor.needsUpdate = true;
      },
    };
    }

    // Free every buffer of the old track before the new one is built.
    let track = null;
    function discard() {
      if (!group) return;
      group.traverse(o => {
        if (o.geometry && !shared.has(o.geometry)) o.geometry.dispose();
        if (o.material && !shared.has(o.material)) o.material.dispose();
        if (o.isInstancedMesh) o.dispose();
      });
      scene.remove(group);
      group = null;
    }
    function setTrack(course) {
      if (!course || course === C || !THEMES[course.theme]) return false;
      discard();
      C = course;
      theme = THEMES[course.theme];
      repaint(theme);
      group = new THREE.Group();
      scene.add(group);
      track = build();
      ring = 0;
      for (const r of ripples) r.set(0, 0, -99);
      return true;
    }
    setTrack(options.course || globalThis.DashCourse);


    // ------------------------------------------------------------ camera
    const eye = new THREE.Vector3(0, 4, -8), aim = new THREE.Vector3(), wantEye = new THREE.Vector3(), wantAim = new THREE.Vector3();
    let peek = 0, held = false, shake = 0, fov = 58, fresh = true;
    // focus: { x, y, z, st, rush } to chase, or { preview: true, ... } for the lobby close-up.
    function chase(dt, focus) {
      if (!focus) return;
      if (!held) peek *= Math.exp(-dt * 2.5);
      if (focus.preview) {
        const narrow = camera.aspect < 1.1;
        wantEye.set(focus.x + (narrow ? 0 : 1.1), focus.y + 2.1, focus.z - 5);
        wantAim.set(focus.x + (narrow ? 0 : 1.5), focus.y + (narrow ? 0.2 : 1.05), focus.z);
      } else {
        const floor = Math.max(focus.y, C.WATER_Y);
        wantEye.set(focus.x + Math.sin(peek) * 7.5, floor + 3.6, focus.z - Math.cos(peek) * 7.5);
        wantAim.set(focus.x, floor + 1.1, focus.z + 3.5);
      }
      const k = fresh || eye.distanceToSquared(wantEye) > 900 ? 1 : 1 - Math.exp(-dt * 9);
      fresh = false;
      eye.lerp(wantEye, k);
      aim.lerp(wantAim, k);
      camera.position.copy(eye);
      if (shake > 0.01 && !calm) {
        camera.position.x += Math.sin(wallClock * 71) * shake * 0.22;
        camera.position.y += Math.sin(wallClock * 57) * shake * 0.18;
      }
      shake *= Math.exp(-dt * 6);
      camera.lookAt(aim);
      const wide = !calm && !focus.preview && (focus.st === 'dive' || focus.st === 'slide' || focus.st === 'skid' || focus.rush > 0);
      fov += ((wide ? 67 : 58) - fov) * (1 - Math.exp(-dt * 8));
      if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); }
      sky.position.set(camera.position.x, 0, camera.position.z);
    }

    // Cosmetic storm lightning: two quick flickers every few seconds, never under reduced motion.
    function lightning() {
      if (C.theme !== 'storm') return;
      const k = wallClock % FLASH_EVERY, flash = !calm && (k < 0.07 || (k > 0.15 && k < 0.2)) ? 1 : 0;
      ambient.intensity = theme.ambient + flash * 0.6;
      sky.material.color.setScalar(1 + flash * 1.1);
    }

    // ------------------------------------------------------------ frame, size, quality
    let slow = 0, frames = 0, average = 16.7, width = 960, tall = 540;
    function resize(w, h) {
      width = w || width; tall = h || tall;
      renderer.setSize(width, tall, false);
      camera.aspect = width / tall;
      camera.updateProjectionMatrix();
    }
    // Sustained slow frames lower the resolution a notch: 1.5, 1.25, 1.
    function govern(dt) {
      average += (Math.min(dt * 1000, 100) - average) * 0.05;
      frames++;
      slow = average > 21 ? slow + dt : 0;
      if (slow > 2 && dpr > 1) {
        dpr = Math.max(1, dpr - 0.25);
        renderer.setPixelRatio(dpr);
        resize();
        slow = 0;
        average = 16.7;
      }
    }

    const api = {
      THREE, scene, camera, renderer,
      // Swap to another course (from DashCourse.get); the camera cuts to its start.
      setTrack(course) { if (setTrack(course)) fresh = true; },
      /* dt: frame seconds; t: course time; state: burst melons and button stops; focus: whom to follow;
         people: racer positions (for their shadows). */
      update(dt, t, seed, state, focus, people) {
        wallClock += dt;
        uniforms.uTime.value = wallClock;
        ring = Math.max(0, ring - dt * 0.35);
        track.frame(t, seed, state, people);
        lightning();
        chase(dt, focus);
        govern(dt);
      },
      render() { renderer.render(scene, camera); },
      resize,
      splash(x, z) {
        const oldest = ripples.reduce((a, b) => (b.z < a.z ? b : a));
        oldest.set(x, z, wallClock);
      },
      shake(amount) { shake = Math.max(shake, amount); },
      ringBell() { ring = 1; },
      look(dx, holding) {
        held = holding;
        peek = Math.max(-PEEK, Math.min(PEEK, peek + dx));
      },
      cut() { fresh = true; },
      setReducedMotion(on) { calm = !!on; },
      perf: () => ({ fps: Math.round(1000 / average), ms: Math.round(average * 10) / 10, frames, dpr,
        calls: renderer.info?.render.calls ?? 0, triangles: renderer.info?.render.triangles ?? 0 }),
    };
    return api;
  }

  globalThis.DashScene = Object.freeze({ create });
})();
