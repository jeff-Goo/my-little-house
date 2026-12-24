/* HAPPY RACE · the four karts and their drivers. Original shapes, built from code; one vertex-coloured
   material, so a kart is eight draw calls (body, lamps, head, waving arm, four wheels). Shapes are built once per style and shared. */
(() => {
  'use strict';

  /* A geometry bin: parts are baked into one buffer with a colour per vertex. */
  function bin(THREE) {
    const pos = [], nor = [], col = [], swing = [], tagged = {};
    const c2 = new THREE.Color();
    const c = new THREE.Color(), v = new THREE.Vector3(), nm = new THREE.Matrix3();
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), at = new THREE.Vector3(), sc = new THREE.Vector3();
    const api = {
      count: () => pos.length / 3,
      sway: null,                                          // set to a number to give the next vertices a flutter weight
      // Bake a geometry with a transform: [x,y,z], [rx,ry,rz], [sx,sy,sz].
      add(geometry, color, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1], tag) {
        const g = geometry.index ? geometry.toNonIndexed() : geometry;
        if (!g.attributes.normal) g.computeVertexNormals();
        m.compose(at.set(p[0], p[1], p[2]), q.setFromEuler(e.set(r[0], r[1], r[2])), sc.set(s[0], s[1], s[2]));
        nm.getNormalMatrix(m);
        c.set(color);
        const start = pos.length / 3, P = g.attributes.position, N = g.attributes.normal;
        for (let i = 0; i < P.count; i++) {
          v.fromBufferAttribute(P, i).applyMatrix4(m); pos.push(v.x, v.y, v.z);
          v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); nor.push(v.x, v.y, v.z);
          col.push(c.r, c.g, c.b);
          if (api.sway !== null) swing.push(api.sway);
        }
        if (tag) (tagged[tag] ||= []).push([start, P.count]);
        if (g !== geometry) g.dispose();
        geometry.dispose();
        return api;
      },
      // Four corners, counter-clockwise seen from the front.
      quad(a, b, d, f, color) { return api.blend(a, b, d, f, color, color); },
      // The same with a gradient: a and b take `color`, d and f take `far`; sways are flutter weights for the two edges.
      blend(a, b, d, f, color, far, swayNear = api.sway, swayFar = swayNear) {
        c.set(color); c2.set(far);
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = f[0] - a[0], wy = f[1] - a[1], wz = f[2] - a[2];
        let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;
        for (const p of [a, b, d, a, d, f]) {
          const q = p === a || p === b ? c : c2;
          pos.push(p[0], p[1], p[2]); nor.push(nx, ny, nz); col.push(q.r, q.g, q.b);
          if (api.sway !== null) swing.push(p === a || p === b ? swayNear : swayFar);
        }
        return api;
      },
      tri(a, b, d, color) {
        c.set(color);
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = d[0] - a[0], wy = d[1] - a[1], wz = d[2] - a[2];
        let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;
        for (const p of [a, b, d]) { pos.push(p[0], p[1], p[2]); nor.push(nx, ny, nz); col.push(c.r, c.g, c.b); if (api.sway !== null) swing.push(api.sway); }
        return api;
      },
      geometry() {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        if (swing.length) g.setAttribute('sway', new THREE.Float32BufferAttribute(swing, 1));
        g.userData.tagged = tagged;
        g.computeBoundingSphere();
        return g;
      },
    };
    return api;
  }

  // A bevelled slab from a side profile [[z, y], ...], `width` across.
  function hull(THREE, profile, width, bevel = .08) {
    const shape = new THREE.Shape();
    profile.forEach(([z, y], i) => i ? shape.lineTo(z, y) : shape.moveTo(z, y));
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(.02, width - bevel * 2), bevelEnabled: true,
      bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, steps: 1, curveSegments: 4 });
    g.translate(0, 0, -(width - bevel * 2) / 2);
    g.rotateY(-Math.PI / 2);                             // profile z runs forward, the extrusion runs across
    return g;
  }

  // Silhouettes differ per kart, not just the paint.
  const STYLES = Object.freeze({
    sunset: { nose: 1.85, tail: -1.65, width: 1.25, belly: .62, wing: 1.28, wingW: 1.9, pod: .36, fin: false, helmet: '#fff4df', suit: '#e8643b', number: 5 },
    coral: { nose: 1.6, tail: -1.5, width: 1.18, belly: .72, wing: 1.1, wingW: 1.55, pod: .46, fin: false, helmet: '#ffd1dc', suit: '#2fa6a0', number: 7 },
    owl: { nose: 2.15, tail: -1.8, width: 1.34, belly: .54, wing: 1.42, wingW: 2.1, pod: .34, fin: true, helmet: '#2d2450', suit: '#f2c14e', number: 3 },
    leopard: { nose: 1.95, tail: -1.55, width: 1.08, belly: .6, wing: 1.2, wingW: 1.7, pod: .3, fin: true, helmet: '#53d1ff', suit: '#34405e', number: 8 },
  });
  const WHEEL_R = .42, DARK = '#232028', METAL = '#c9ced8', CHROME = '#eef1f6', SKIN = '#f1bd96';
  // Seven-segment strokes for the number plate.
  const SEGMENTS = { 3: 'abcdg', 5: 'afgcd', 7: 'abc', 8: 'abcdefg' };
  const STROKES = { a: [0, .1, 1], b: [-.05, .05, 0], c: [-.05, -.05, 0], d: [0, -.1, 1], e: [.05, -.05, 0], f: [.05, .05, 0], g: [0, 0, 1] };

  const SHOULDER = [-.31, .46, -.46];                      // the driver's right, above the belly line
  function buildBody(THREE, style, paint, stripe) {
    const b = bin(THREE), box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
    const { nose, tail, width, belly } = style;
    // Racing chassis: a floor pan, a sculpted tub and a sloping nose.
    b.add(hull(THREE, [[tail, .24], [nose - .25, .24], [nose - .2, .36], [tail, .38]], width + .2, .05), DARK);
    b.add(hull(THREE, [[tail + .05, .36], [nose, .32], [nose - .12, .5], [.75, belly + .1], [.35, belly + .12], [.2, belly - .06],
      [-.75, belly - .06], [-.95, belly + .28], [tail + .1, belly + .18]], width, .14), paint, undefined, undefined, undefined, 'paint');
    b.add(hull(THREE, [[.7, belly + .08], [nose - .1, .51], [nose - .16, .54], [.7, belly + .15]], width * .3, .02), stripe, [0, .005, 0]);
    for (const x of [-1, 1]) {
      b.add(hull(THREE, [[-.7, .3], [.65, .3], [.45, .62], [-.62, .66]], style.pod, .1), paint, [x * (width / 2 + style.pod / 2 - .1), 0, 0], undefined, undefined, 'paint');
      b.add(box(.04, .07, .9), stripe, [x * (width / 2 + style.pod - .09), .5, -.05]);
      // Dual exhaust pipes.
      b.add(new THREE.CylinderGeometry(.11, .1, .55, 12, 1, true), CHROME, [x * .34, .56, tail - .12], [Math.PI / 2 - .12, 0, 0]);
      b.add(new THREE.CircleGeometry(.095, 12), '#120d0d', [x * .34, .527, tail - .385], [-.12, Math.PI, 0]);
      // Wing struts and end plates.
      b.add(box(.07, style.wing - belly, .1), DARK, [x * .42, (style.wing + belly) / 2, tail + .12], [-.15, 0, 0]);
      b.add(hull(THREE, [[-.28, -.16], [.22, -.1], [.18, .16], [-.3, .18]], .08, .02), paint, [x * style.wingW / 2, style.wing, tail - .02], undefined, undefined, 'paint');
      // Front spoiler end plates and axles.
      b.add(box(.08, .2, .42), stripe, [x * .98, .34, nose - .02]);
      b.add(new THREE.CylinderGeometry(.05, .05, width + .5, 8), METAL, [0, .42, x > 0 ? 1.15 : -1.12], [0, 0, Math.PI / 2]);
      // Mirrors.
      b.add(box(.05, .22, .05), DARK, [x * .6, belly + .2, .55], [0, 0, -x * .5]);
      b.add(new THREE.SphereGeometry(.11, 10, 6), paint, [x * .68, belly + .32, .55], undefined, [1.1, .8, .7], 'paint');
    }
    b.add(box(1.95, .07, .4), paint, [0, .29, nose + .02], [.08, 0, 0], undefined, 'paint');
    b.add(box(style.wingW, .08, .5), paint, [0, style.wing, tail - .02], [.16, 0, 0], undefined, 'paint');
    b.add(box(style.wingW - .06, .03, .12), stripe, [0, style.wing + .07, tail - .14], [.16, 0, 0]);
    if (style.fin) b.add(hull(THREE, [[-.6, 0], [.2, 0], [-.45, .45], [-.62, .45]], .07, .02), stripe, [0, belly + .16, tail + .55]);
    // Engine block and intakes behind the seat.
    b.add(box(.72, .34, .5), DARK, [0, belly + .14, tail + .42]);
    for (let i = 0; i < 4; i++) b.add(box(.66, .035, .06), METAL, [0, belly + .33, tail + .24 + i * .12]);
    // Seat, dashboard and number plate.
    b.add(hull(THREE, [[-.82, belly - .08], [-.5, belly - .04], [-.72, belly + .55], [-.95, belly + .5]], .7, .07), DARK);
    b.add(box(.62, .16, .2), DARK, [0, belly + .1, .42], [-.4, 0, 0]);
    b.add(box(.46, .3, .04), '#fdf6e3', [0, belly + .02, tail - .02]);
    for (const s of SEGMENTS[style.number]) {
      const [x, y, flat] = STROKES[s];
      b.add(box(flat ? .12 : .03, flat ? .03 : .12, .02), DARK, [x, belly + .02 + y, tail - .05]);
    }
    // Driver: legs, torso, arms and hands on the wheel. The head is its own mesh.
    const suit = style.suit, limb = (r, len, color, p, rot) => b.add(new THREE.CylinderGeometry(r * .85, r, len, 10), color, p, rot);
    b.add(new THREE.SphereGeometry(.34, 14, 10), suit, [0, belly + .28, -.48], [-.12, 0, 0], [1, 1.3, .8]);
    b.add(new THREE.TorusGeometry(.19, .05, 6, 16), stripe, [0, belly + .6, -.46], [Math.PI / 2, 0, 0]);
    for (const x of [-1, 1]) {
      limb(.11, .7, '#2b2b3d', [x * .18, belly - .03, .02], [1.62, 0, 0]);
      b.add(new THREE.SphereGeometry(.13, 10, 8), suit, [x * .31, belly + .46, -.46]);
      if (x < 0) continue;                                 // the right arm is its own mesh: it waves
      limb(.09, .42, suit, [x * .37, belly + .32, -.27], [1.0, 0, x * .12]);
      limb(.075, .42, suit, [x * .27, belly + .24, .05], [1.55, -x * .25, 0]);
      b.add(new THREE.SphereGeometry(.1, 10, 8), '#fff8ea', [x * .2, belly + .26, .27]);
    }
    b.add(new THREE.TorusGeometry(.21, .035, 8, 20), DARK, [0, belly + .25, .31], [-.45, 0, 0]);
    return b.geometry();
  }

  // Pivots at the shoulder, resting on the wheel.
  function buildArm(THREE, style) {
    const b = bin(THREE), [sx, sy, sz] = SHOULDER;
    b.add(new THREE.CylinderGeometry(.0765, .09, .42, 10), style.suit, [-.37 - sx, .32 - sy, -.27 - sz], [1.0, 0, -.12]);
    b.add(new THREE.CylinderGeometry(.064, .075, .42, 10), style.suit, [-.27 - sx, .24 - sy, .05 - sz], [1.55, .25, 0]);
    b.add(new THREE.SphereGeometry(.12, 10, 8), '#fff8ea', [-.2 - sx, .26 - sy, .27 - sz]);
    return b.geometry();
  }

  function buildHead(THREE, style, paint) {
    const b = bin(THREE);
    b.add(new THREE.SphereGeometry(.25, 16, 12), SKIN, [0, .2, .02]);
    // Helmet shell, open at the face.
    b.add(new THREE.SphereGeometry(.31, 20, 12, 0, Math.PI * 2, 0, Math.PI * .56), style.helmet, [0, .24, -.01], [-.28, 0, 0]);
    b.add(new THREE.SphereGeometry(.318, 6, 10, Math.PI * 1.44, Math.PI * .12, 0, Math.PI * .5), paint, [0, .24, -.01], [-.28, 0, 0], undefined, 'paint');
    b.add(new THREE.SphereGeometry(.322, 6, 10, Math.PI * .44, Math.PI * .12, 0, Math.PI * .5), paint, [0, .24, -.01], [-.28, 0, 0], undefined, 'paint');
    for (const x of [-1, 1]) {
      b.add(new THREE.SphereGeometry(.052, 8, 6), '#ffffff', [x * .092, .23, .235]);
      b.add(new THREE.SphereGeometry(.028, 8, 6), '#27213a', [x * .092, .23, .282]);
      b.add(new THREE.SphereGeometry(.038, 8, 6), '#ef8d86', [x * .15, .14, .19], undefined, [1, .7, .5]);
      b.add(new THREE.CylinderGeometry(.075, .075, .07, 10), paint, [x * .3, .2, -.02], [0, 0, Math.PI / 2], undefined, 'paint');
    }
    b.add(new THREE.TorusGeometry(.065, .016, 6, 10, Math.PI), '#7c2f35', [0, .13, .245], [0, 0, Math.PI]);
    b.add(new THREE.BoxGeometry(.44, .055, .09), '#2a3550', [0, .375, .235], [-.3, 0, 0]);    // goggles pushed up
    return b.geometry();
  }

  function buildWheel(THREE, wide) {
    const b = bin(THREE), tube = wide ? .17 : .14;
    b.add(new THREE.TorusGeometry(WHEEL_R - tube, tube, 8, 22), DARK, [0, 0, 0], [0, Math.PI / 2, 0]);
    b.add(new THREE.CylinderGeometry(.2, .2, tube * .9, 14, 1, true), METAL, [0, 0, 0], [0, 0, Math.PI / 2]);
    for (const x of [-1, 1]) {
      b.add(new THREE.CylinderGeometry(.075, .09, .06, 10), '#ffcf4a', [x * tube * .95, 0, 0], [0, 0, -x * Math.PI / 2]);
      for (let i = 0; i < 5; i++) {
        const a = i / 5 * Math.PI * 2;
        b.add(new THREE.BoxGeometry(.035, .2, .055), CHROME, [x * tube * .75, Math.cos(a) * .12, Math.sin(a) * .12], [a, 0, 0]);
      }
    }
    return b.geometry();
  }

  function buildLamps(THREE, style) {
    const b = bin(THREE), { nose, tail, belly } = style;
    for (const x of [-1, 1]) {
      b.add(new THREE.SphereGeometry(.09, 10, 8), '#fff5c0', [x * .42, .46, nose - .14], undefined, [1, .7, .6]);
      b.add(new THREE.BoxGeometry(.24, .1, .06), '#ff3326', [x * .42, belly + .05, tail - .02], undefined, undefined, 'tail');
    }
    return b.geometry();
  }

  function repaint(THREE, geometry, color) {
    const c = new THREE.Color(color), attr = geometry.attributes.color;
    for (const [start, count] of geometry.userData.tagged.paint || []) for (let i = start; i < start + count; i++) attr.setXYZ(i, c.r, c.g, c.b);
    attr.needsUpdate = true;
  }

  // Shapes per style. prepare() builds them a part at a time, so a loader can spread the work over frames.
  const shapes = new Map(), STRIPE = '#fff1cf', PLAIN = '#ffb23d';
  function* prepare(THREE, id) {
    let kit = shapes.get(id);
    if (!kit) shapes.set(id, kit = {});
    const style = STYLES[id];
    for (const [part, make] of [['body', () => buildBody(THREE, style, PLAIN, STRIPE)], ['head', () => buildHead(THREE, style, PLAIN)],
      ['arm', () => buildArm(THREE, style)], ['lamps', () => buildLamps(THREE, style)], ['front', () => buildWheel(THREE, false)], ['rear', () => buildWheel(THREE, true)]]) {
      if (!kit[part]) { kit[part] = make(); yield part; }
    }
    return kit;
  }
  function shapesOf(THREE, id) {
    const run = prepare(THREE, id);
    for (;;) { const next = run.next(); if (next.done) return next.value; }
  }
  // Same shape, own colours.
  function tinted(THREE, base) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', base.attributes.position); g.setAttribute('normal', base.attributes.normal);
    g.setAttribute('color', base.attributes.color.clone());
    g.userData.tagged = base.userData.tagged;
    g.boundingSphere = base.boundingSphere;
    return g;
  }

  /* opts: kart id, color (livery). Returns a model with update(racer, dt, pose) that allocates nothing. */
  function create(THREE, opts = {}) {
    const id = STYLES[opts.kart] ? opts.kart : 'sunset', style = STYLES[id];
    const paint = opts.color || PLAIN, kit = shapesOf(THREE, id);
    const solid = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: !!opts.ghost, opacity: opts.ghost ? .32 : 1, depthWrite: !opts.ghost });
    const glow = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: !!opts.ghost, opacity: opts.ghost ? .32 : 1 });
    let shown = paint;
    const group = new THREE.Group(), tilt = new THREE.Group(), chassis = new THREE.Group(), head = new THREE.Group();
    group.name = 'kart:' + id;
    const body = new THREE.Mesh(tinted(THREE, kit.body), solid);
    const lamps = new THREE.Mesh(tinted(THREE, kit.lamps), glow);
    const skull = new THREE.Mesh(tinted(THREE, kit.head), solid);
    const arm = new THREE.Mesh(kit.arm, solid);
    arm.position.set(SHOULDER[0], style.belly + SHOULDER[1], SHOULDER[2]);
    repaint(THREE, body.geometry, paint); repaint(THREE, skull.geometry, paint);
    head.position.set(0, style.belly + .58, -.44);
    head.add(skull);
    chassis.add(body, lamps, head, arm);
    tilt.add(chassis);
    const wheels = [], pivots = [];
    for (const [z, wide] of [[1.15, false], [-1.12, true]]) {
      const geometry = wide ? kit.rear : kit.front;
      for (const x of [-1, 1]) {
        const pivot = new THREE.Group(), wheel = new THREE.Mesh(geometry, solid);
        pivot.position.set(x * (style.width / 2 + .25), WHEEL_R, z);
        pivot.add(wheel); tilt.add(pivot); wheels.push(wheel); pivots.push(pivot);
      }
    }
    group.add(tilt);
    const tailRange = lamps.geometry.userData.tagged.tail, tailColor = lamps.geometry.attributes.color;
    let squash = 0, squashV = 0, wasAir = false, yaw = 0, flip = 0, lastV = 0, lit = false, wave = 0, beat = 0;
    const LIFT = .8;                                      // height the kart rolls about

    function brake(on) {
      if (on === lit) return;
      lit = on;
      for (let n = 0; n < tailRange.length; n++) {
        const start = tailRange[n][0], end = start + tailRange[n][1];
        for (let i = start; i < end; i++) tailColor.setXYZ(i, 1, on ? .75 : .2, on ? .55 : .15);
      }
      tailColor.needsUpdate = true;
    }
    /* racer: a sim kart, or {v, steer, drift, driftDir, air, trick, spin, cheer}; calm drops the flourishes.
       Positive steer and driftDir are LEFT, the way three.js turns about +Y. */
    function update(racer, dt, calm) {
      const k = Math.min(1, dt * 10);
      if (wasAir && !racer.air) squashV -= 2.6;          // landing compresses the suspension
      if (!wasAir && racer.air) squashV += 1.6;
      wasAir = racer.air;
      squashV += (-squash * 140 - squashV * 11) * Math.min(dt, .03);
      squash += squashV * Math.min(dt, .03);
      chassis.position.y = squash * .8;
      chassis.scale.y = 1 + squash * .35;
      const slide = racer.drift ? racer.driftDir : 0;
      // The sim owns the drift lean, because its guardrails must hold the kart as drawn.
      if (racer.lean === undefined || racer.remote) yaw += (slide * .34 - yaw) * Math.min(1, dt * 8); else yaw = racer.lean;
      const turn = racer.spin > 0 ? globalThis.CircuitCore.spinAngle(racer) : yaw;
      tilt.rotation.y = turn;
      // Trick: one full barrel roll about the kart's middle while airborne, thrown towards the steering.
      if (racer.air && racer.trick && !calm) flip = Math.min(Math.PI * 2, flip + dt * 10);
      else flip = racer.air && flip > 0 && flip < Math.PI * 2 ? Math.min(Math.PI * 2, flip + dt * 10) : 0;
      const roll = flip, hop = racer.hop > 0 && !racer.air ? Math.sin(Math.PI * Math.min(1, racer.hop / .18)) * (calm ? .12 : .34) : 0;
      tilt.rotation.z = roll;
      tilt.position.set(LIFT * Math.sin(roll) * Math.cos(turn), LIFT * (1 - Math.cos(roll)) + (roll > 0 ? Math.sin(roll / 2) * .5 : 0) + hop, -LIFT * Math.sin(roll) * Math.sin(turn));
      // The driver waves on tricks and past the flag.
      const cheering = (racer.trick && racer.air) || racer.cheer > 0 || (racer.finish !== null && racer.finish !== undefined);
      wave += ((cheering ? 1 : 0) - wave) * k;
      beat += dt * 11;
      arm.rotation.x = -1.75 * wave;
      arm.rotation.z = wave * (.25 + (calm ? 0 : Math.sin(beat) * .4));
      head.rotation.y += (racer.steer * .55 - head.rotation.y) * k;
      head.rotation.z += (-racer.steer * .22 - head.rotation.z) * k;
      chassis.rotation.z += ((calm ? 0 : racer.steer * .04) - chassis.rotation.z) * k;    // body rolls outwards
      body.rotation.z = 0;
      const spin = racer.v * dt / WHEEL_R;
      for (let i = 0; i < 4; i++) {
        wheels[i].rotation.x = (wheels[i].rotation.x + spin) % (Math.PI * 2);
        if (i < 2) pivots[i].rotation.y = racer.steer * .38 - slide * .2;
      }
      brake(racer.v - lastV < -6 * dt && racer.v > 1);
      lastV = racer.v;
    }
    const triangles = (body.geometry.attributes.position.count + lamps.geometry.attributes.position.count + skull.geometry.attributes.position.count + kit.arm.attributes.position.count
      + 2 * wheels[0].geometry.attributes.position.count + 2 * wheels[2].geometry.attributes.position.count) / 3;
    return { id, group, chassis, head, wheels, pivots, update, triangles, meshes: 8, paint: () => shown,
      setColor(color) { shown = color; repaint(THREE, body.geometry, color); repaint(THREE, skull.geometry, color); },
      dispose() { for (const g of [body.geometry, lamps.geometry, skull.geometry]) g.dispose(); solid.dispose(); glow.dispose(); } };
  }

  const LIVERIES = Object.freeze(['#ffb23d', '#ff5a36', '#38c6d9', '#9be35a', '#ff8fc7', '#e9eef6']);
  globalThis.CircuitKarts = Object.freeze({ create, prepare, bin, hull, STYLES, LIVERIES, WHEEL_R });
})();
