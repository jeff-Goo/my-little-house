/* The other operators: one InstancedMesh per body part for all ten, posed on the CPU. Also their weapons,
   blob shadows, muzzle flashes, grenades in flight, drops and the C4. Zero blood; no per-frame allocation. */
(() => {
  'use strict';
  const Art = globalThis.ArenaArt, VM = globalThis.ArenaViewmodel, Map3 = globalThis.ArenaMap, { WEAPONS } = globalThis.ArenaTune;
  const TEAM = Object.freeze({
    CT: { cloth: '#2e3f66', dark: '#1f2942', trim: '#e9dfc6', boot: '#2a2a30' },
    T: { cloth: '#b98a45', dark: '#74302a', trim: '#e2c48a', boot: '#4a3226' },
  });
  const LEG = .45, UPPER = .29, FORE = .30;
  // [mesh, name shown in the lobby]
  const KITS = Object.freeze({
    CT: Object.freeze([['helmet', '战术头盔'], ['goggles', '沙漠护目镜'], ['beret', '侦察贝雷帽']]),
    T: Object.freeze([['wrap', '砂城头巾'], ['mask', '风镜面罩'], ['cap', '突击帽']]),
  });

  function create(THREE, scene, sunAt) {
    const lin = hex => Art.linear(THREE, hex);
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), ONE = new THREE.Vector3(1, 1, 1),
      ZERO = new THREE.Matrix4().makeScale(0, 0, 0), tint = new THREE.Color();
    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    const ball = new THREE.SphereGeometry(1, 12, 9), cube = new THREE.BoxGeometry(1, 1, 1),
      tube = new THREE.CylinderGeometry(1, 1, 1, 8), taper = new THREE.CylinderGeometry(1, .72, 1, 8),
      dome = new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    const part = (geometry, x, y, z, sx, sy, sz, color, rx = 0, ry = 0, rz = 0) => ({ geometry, color: lin(color),
      matrix: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)) });
    const star = (x, y, z, color) => [0, 1, 2].map(i => part(cube, x, y, z, .075, .018, .012, color, 0, 0, i * Math.PI / 3));
    const C = TEAM.CT, T = TEAM.T;
    const geo = {
      pelvis: [part(cube, 0, 0, 0, .34, .17, .23, '#ffffff'), part(cube, 0, .075, 0, .35, .045, .24, '#77706a'),
        part(cube, -.13, -.01, -.13, .08, .1, .05, '#9a9088'), part(cube, .13, -.01, -.13, .08, .1, .05, '#9a9088')],
      torsoCT: [part(cube, 0, .10, 0, .38, .26, .23, C.cloth), part(cube, 0, .30, 0, .44, .20, .25, C.cloth),
        part(cube, 0, .22, -.135, .30, .28, .05, C.dark), part(cube, -.09, .12, -.17, .09, .10, .035, C.trim), part(cube, .09, .12, -.17, .09, .10, .035, C.trim),
        part(cube, 0, .22, .15, .28, .30, .09, C.dark), part(cube, 0, .405, 0, .30, .03, .20, C.trim), part(tube, 0, .43, 0, .065, .07, .065, '#c99a76'),
        ...star(.09, .31, -.168, C.trim), part(cube, -.225, .34, 0, .02, .08, .10, C.trim), part(cube, .225, .34, 0, .02, .08, .10, C.trim)],
      torsoT: [part(cube, 0, .10, 0, .37, .26, .22, T.cloth), part(cube, 0, .30, 0, .43, .20, .24, T.cloth),
        part(cube, 0, .20, -.126, .12, .36, .02, T.trim), part(cube, 0, .21, -.13, .50, .07, .02, T.dark, 0, 0, .72),
        part(cube, -.10, .10, -.14, .09, .11, .05, T.dark), part(cube, 0, .40, 0, .30, .08, .27, T.dark), part(cube, -.08, .31, -.15, .09, .20, .03, T.dark, 0, 0, -.2),
        part(cube, .07, .28, .15, .09, .28, .03, T.dark, -.2), part(tube, 0, .45, 0, .068, .06, .068, '#c99a76'), part(cube, 0, .08, .13, .20, .16, .05, '#8a6a3a')],
      head: [part(ball, 0, 0, 0, .118, .140, .125, '#d9a883'), part(cube, -.045, .012, -.118, .030, .020, .012, '#2b1d18'),
        part(cube, .045, .012, -.118, .030, .020, .012, '#2b1d18'), part(cube, 0, -.02, -.125, .026, .040, .026, '#c99572')],
      helmet: [part(dome, 0, .02, .005, .158, .150, .165, C.dark), part(tube, 0, .022, .005, .164, .030, .172, C.cloth),
        part(cube, 0, .06, -.158, .11, .05, .02, C.trim), part(cube, -.145, -.01, .01, .025, .09, .08, C.dark), part(cube, .145, -.01, .01, .025, .09, .08, C.dark),
        ...star(0, .10, -.148, C.trim)],
      wrap: [part(ball, 0, .065, .018, .140, .100, .148, T.dark), part(tube, 0, .045, .006, .135, .045, .143, T.trim),
        part(cube, .06, -.06, .14, .09, .22, .035, T.dark, .28, 0, .12), part(cube, -.03, -.04, .15, .07, .16, .03, T.dark, .36, 0, -.14),
        part(cube, 0, -.075, -.085, .17, .085, .075, T.dark)],
      // Alternate headgear: same silhouette budget, one draw each.
      goggles: [part(dome, 0, .025, .005, .150, .130, .158, '#b59a6c'), part(tube, 0, .03, .005, .156, .028, .164, '#7a6444'),
        part(cube, 0, .055, -.150, .25, .072, .045, '#2a2a30'), part(cube, -.062, .055, -.176, .092, .050, .012, '#7fd4e0'),
        part(cube, .062, .055, -.176, .092, .050, .012, '#7fd4e0'), part(cube, -.140, .05, -.02, .02, .03, .18, '#2a2a30'), part(cube, .140, .05, -.02, .02, .03, .18, '#2a2a30')],
      beret: [part(ball, .025, .095, .01, .160, .062, .160, '#7b2f36'), part(tube, 0, .072, .006, .128, .034, .136, '#1f2942'),
        part(cube, -.07, .085, -.135, .040, .045, .014, C.trim), part(ball, .12, .11, .02, .06, .05, .07, '#7b2f36')],
      mask: [part(ball, 0, .06, .015, .138, .096, .145, '#4b4037'), part(cube, 0, -.062, -.092, .185, .100, .082, T.dark),
        part(cube, 0, .030, -.128, .215, .062, .030, '#2a2a30'), part(cube, -.052, .030, -.146, .078, .042, .010, '#e8b25a'),
        part(cube, .052, .030, -.146, .078, .042, .010, '#e8b25a'), part(cube, .05, -.09, .13, .08, .18, .035, T.dark, .3, 0, .1)],
      cap: [part(dome, 0, .045, .008, .134, .105, .140, T.dark), part(tube, 0, .048, .008, .137, .026, .143, '#4a3226'),
        part(cube, 0, .055, -.165, .135, .016, .090, T.dark, -.12), part(cube, 0, .09, -.128, .05, .03, .012, T.trim)],
      upperArm: [part(taper, 0, -UPPER / 2, 0, .068, UPPER, .068, '#ffffff'), part(ball, 0, 0, 0, .075, .075, .075, '#ffffff'), part(tube, 0, -UPPER * .7, 0, .064, .035, .064, '#d8d0c0')],
      forearm: [part(taper, 0, -FORE * .42, 0, .055, FORE * .84, .055, '#ffffff'), part(ball, 0, 0, 0, .052, .052, .052, '#ffffff'),
        part(cube, 0, -FORE * .9, 0, .075, .085, .085, '#59463a'), part(tube, 0, -FORE * .8, 0, .048, .03, .048, '#8a5a34')],
      thigh: [part(taper, 0, -LEG / 2, 0, .100, LEG, .100, '#ffffff'), part(ball, 0, 0, 0, .10, .09, .10, '#ffffff'), part(cube, 0, -LEG * .45, -.085, .09, .12, .035, '#a89c8c')],
      shin: [part(taper, 0, -LEG * .42, 0, .075, LEG * .84, .075, '#ffffff'), part(ball, 0, -.01, -.04, .06, .065, .05, '#8a8076'),
        part(cube, 0, -LEG + .02, -.05, .13, .11, .25, '#4a423c'), part(cube, 0, -LEG - .045, -.05, .14, .035, .27, '#2a2622')],
    };
    const COUNT = { pelvis: 10, torsoCT: 10, torsoT: 10, head: 10, helmet: 10, wrap: 10, goggles: 10, beret: 10, mask: 10, cap: 10, upperArm: 20, forearm: 20, thigh: 20, shin: 20 };
    const meshes = {};
    function instanced(name, geometry, mat, count) {
      const mesh = new THREE.InstancedMesh(geometry, mat, count);
      mesh.name = name; mesh.frustumCulled = false;
      for (let i = 0; i < count; i++) { mesh.setMatrixAt(i, ZERO); mesh.setColorAt(i, tint.setRGB(1, 1, 1)); }
      mesh.count = 0;
      scene.add(mesh);
      return mesh;
    }
    for (const [name, parts] of Object.entries(geo)) meshes[name] = instanced('op-' + name, Art.mergeGeometries(THREE, parts), material, COUNT[name]);
    ball.dispose(); cube.dispose(); tube.dispose(); taper.dispose(); dome.dispose();

    // Third-person weapons: one draw per silhouette, shared by hands, drops and grenades in flight.
    const gunMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const GUNS = { ak: 16, m4: 16, awp: 14, usp: 20, knife: 10, he: 16 };
    const guns = {};
    for (const [id, count] of Object.entries(GUNS)) guns[id] = instanced('gun-' + id, VM.lowGeometry(THREE, id), gunMat, count);
    const gunKind = id => WEAPONS[id].kind === 'nade' ? 'he' : WEAPONS[id].slot === 2 ? 'usp' : id;

    // Blob shadows, pushed away from the sun.
    const blobMap = Art.texture(THREE, Art.canvas(64, 64, g => {
      const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
      grad.addColorStop(0, 'rgba(40,26,56,.62)'); grad.addColorStop(1, 'rgba(40,26,56,0)');
      g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
    }), false);
    const blobGeometry = new THREE.PlaneGeometry(1, 1);
    blobGeometry.rotateX(-Math.PI / 2);
    const blobs = instanced('op-blobs', blobGeometry, new THREE.MeshBasicMaterial({ map: blobMap, transparent: true, depthWrite: false }), 10);
    const flashGeometry = Art.mergeGeometries(THREE, [0, Math.PI / 2].map(r => ({ geometry: new THREE.PlaneGeometry(.34, .34), matrix: new THREE.Matrix4().makeRotationY(r), color: lin('#ffd890') })));
    const flashes = instanced('op-flashes', flashGeometry, new THREE.MeshBasicMaterial({ vertexColors: true, map: (() => {
      const map = Art.texture(THREE, Art.canvas(64, 64, g => {
        const grad = g.createRadialGradient(32, 32, 0, 32, 32, 30);
        grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(.4, 'rgba(255,200,90,.7)'); grad.addColorStop(1, 'rgba(255,140,40,0)');
        g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
      }), false);
      return map;
    })(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false }), 10);

    // The C4: a brick of putty, a keypad and a lamp that blinks with each beep.
    const c4 = new THREE.Group();
    {
      const unit = new THREE.BoxGeometry(1, 1, 1);
      c4.add(new THREE.Mesh(Art.mergeGeometries(THREE, [part(unit, 0, .045, 0, .30, .09, .20, '#b9a877'), part(unit, -.07, .095, 0, .09, .02, .14, '#2a2a30'),
        part(unit, .06, .095, -.03, .10, .012, .06, '#2f7f86'), part(unit, 0, .05, .105, .32, .035, .012, '#74302a'), part(unit, 0, .05, -.105, .32, .035, .012, '#74302a'),
        part(unit, .09, .11, .05, .012, .05, .012, '#d7a84a')]), material));
      unit.dispose();
    }
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(.035, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3020, toneMapped: false }));
    lamp.position.set(.03, .12, .03);
    c4.add(lamp);
    c4.visible = false; c4.name = 'c4';
    scene.add(c4);
    let blinkAt = -9;

    // ------------------------------------------------ per-actor memory
    const state = Array.from({ length: 10 }, () => ({ phase: 0, amp: 0, x: 0, z: 0, flinchAt: -9, zone: '', shotAt: -9, deadAt: -1,
      fall: 0, hat: new THREE.Vector3(), hatV: new THREE.Vector3(), spin: 0, muzzle: new THREE.Vector3(), shade: 1 }));
    const root = new THREE.Matrix4(), chest = new THREE.Matrix4(), hand = new THREE.Matrix4(), local = new THREE.Matrix4();
    const hip = new THREE.Vector3(), foot = new THREE.Vector3(), knee = new THREE.Vector3(), shoulder = new THREE.Vector3(), grip = new THREE.Vector3(),
      support = new THREE.Vector3(), elbow = new THREE.Vector3(), mid = new THREE.Vector3(), dir = new THREE.Vector3(), bend = new THREE.Vector3(),
      bx = new THREE.Vector3(), by = new THREE.Vector3(), bz = new THREE.Vector3(), v = new THREE.Vector3(), scaleV = new THREE.Vector3();
    const used = {};
    function put(mesh, matrix, color) {
      const i = used[mesh.name] || 0;
      if (i >= mesh.instanceMatrix.count) return;
      used[mesh.name] = i + 1;
      mesh.setMatrixAt(i, matrix);
      if (color) mesh.setColorAt(i, color);
    }
    // A limb segment from a to b (local space), its front kept towards -z.
    function segment(mesh, a, b, color) {
      by.copy(a).sub(b).normalize();
      bz.set(0, 0, 1).addScaledVector(by, -by.z).normalize();
      bx.crossVectors(by, bz);
      local.makeBasis(bx, by, bz).setPosition(a);
      M.multiplyMatrices(root, local);
      put(mesh, M, color);
    }
    // Two-bone joint: where the middle joint sits, bending towards `pole`.
    function joint(a, b, l1, l2, pole, out) {
      dir.copy(b).sub(a);
      const d = Math.max(.05, Math.min(l1 + l2 - .002, dir.length()));
      dir.normalize();
      const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), up = Math.sqrt(Math.max(0, l1 * l1 - along * along));
      bend.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
      return out.copy(a).addScaledVector(dir, along).addScaledVector(bend, up);
    }
    const FRONT = new THREE.Vector3(0, 0, -1), ELBOW_R = new THREE.Vector3(.8, -1, .2), ELBOW_L = new THREE.Vector3(-.8, -1, .1);
    const clothColor = new THREE.Color(), shinColor = new THREE.Color(), shadeColor = new THREE.Color();

    function pose(a, s, t, dt) {
      const side = a.side, look = TEAM[side];
      const dead = !a.alive;
      if (dead && s.deadAt < 0) {
        s.deadAt = t; s.fall = (a.id % 2 ? 1 : -1) * (.2 + (a.id % 3) * .15);
        s.hat.set(a.x, a.y + 1.68 - a.crouch * .46, a.z);
        s.hatV.set(Math.sin(a.id * 7 + t) * 1.4, 3.2, Math.cos(a.id * 3 + t) * 1.4);
      } else if (!dead) s.deadAt = -1;
      const age = dead ? t - s.deadAt : 0;
      if (age > 4) return;

      const sun = .52 + .5 * sunAt(a.x, a.z);
      s.shade += (sun - s.shade) * Math.min(1, dt * 8);
      shadeColor.setRGB(s.shade, s.shade, s.shade * (1.08 - (s.shade - .52) * .16));
      clothColor.copy(lin(look.cloth)).multiply(shadeColor);
      shinColor.copy(lin(look.dark)).lerp(lin(look.cloth), .5).multiply(shadeColor);

      // Stride from distance actually travelled, so planted feet stay planted.
      const dx = a.x - s.x, dz = a.z - s.z, moved = Math.hypot(dx, dz), speed = Math.hypot(a.vx, a.vz);
      s.x = a.x; s.z = a.z;
      const stride = Math.max(.34, Math.min(.72, .3 + speed * .1));
      if (moved < 1) s.phase = (s.phase + moved / (2 * stride)) % 1;
      s.amp += ((a.onGround && speed > .25 && !dead ? 1 : 0) - s.amp) * Math.min(1, dt * 10);
      const cos = Math.cos(a.yaw), sin = Math.sin(a.yaw);
      const mx = speed > .1 ? (a.vx * cos - a.vz * sin) / speed : 0, mz = speed > .1 ? (a.vx * sin + a.vz * cos) / speed : -1;
      const kneel = a.plant > 0 || a.defuse > 0, crouch = kneel ? 1 : a.crouch, drop = crouch * .42;
      const flinch = Math.max(0, 1 - (t - s.flinchAt) / .25), pitch = dead ? 0 : Math.max(-1.1, Math.min(1.1, a.pitch));

      // Root: position and heading; the fallen tip over about their feet.
      const fall = dead ? Math.min(1, age / .45) : 0;
      E.set(fall * fall * 1.5, a.yaw, fall * s.fall, 'YXZ');
      root.compose(v.set(a.x, a.y + (dead ? .08 * fall : 0), a.z), Q.setFromEuler(E), ONE);

      const bob = Math.abs(Math.sin(s.phase * Math.PI * 2)) * .035 * s.amp + (a.breathe || 0), hipY = .93 - drop + bob;
      local.compose(v.set(0, hipY, 0), Q.identity(), ONE);
      M.multiplyMatrices(root, local);
      put(meshes.pelvis, M, clothColor);
      for (const lr of [-1, 1]) {
        const p = (s.phase + (lr > 0 ? .5 : 0)) % 1;
        const stance = p < .5, k = stance ? p * 2 : (p - .5) * 2;
        const along = (stance ? .5 - k : -.5 + k * k * (3 - 2 * k)) * stride * s.amp;
        const lift = stance ? 0 : Math.sin(k * Math.PI) * .16 * s.amp;
        hip.set(lr * .105, hipY - .03, 0);
        foot.set(lr * .13 + mx * along, .09 + lift, mz * along + (crouch > .5 ? lr * .14 : lr * -.03));
        if (!a.onGround && !dead) foot.set(lr * .12, hipY - .66, .08 + lr * .08);
        if (kneel && lr > 0) foot.set(.13, .09, .42);
        joint(hip, foot, LEG, LEG, FRONT, knee);
        segment(meshes.thigh, hip, knee, clothColor);
        segment(meshes.shin, knee, foot, shinColor);
      }

      const lean = pitch * .3 - crouch * .22 - (s.zone === 'stomach' || s.zone === 'leg' ? flinch * .25 : 0);
      E.set(lean, s.zone !== 'head' ? flinch * .28 * (a.id % 2 ? 1 : -1) : 0, 0, 'YXZ');
      local.compose(v.set(0, hipY + .06, 0), Q.setFromEuler(E), ONE);
      chest.multiplyMatrices(root, local);
      put(side === 'CT' ? meshes.torsoCT : meshes.torsoT, chest, shadeColor);

      const headY = hipY + .73;
      E.set(pitch * .8 + (s.zone === 'head' ? flinch * .5 : 0), 0, 0);
      local.compose(v.set(0, headY, lean * .32), Q.setFromEuler(E), ONE);
      M.multiplyMatrices(root, local);
      put(meshes.head, M, shadeColor);
      const hatMesh = meshes[(KITS[side][a.skin | 0] || KITS[side][0])[0]];
      if (!dead) put(hatMesh, M, shadeColor);
      else {
        // The hat pops off, spins and settles.
        const floor = (Map3.floorY(s.hat.x, s.hat.z) ?? a.y) + .08;
        if (s.hat.y > floor || s.hatV.y > 0) {
          s.hatV.y -= 9.8 * dt;
          s.hat.addScaledVector(s.hatV, dt);
          s.spin += dt * 9;
          if (s.hat.y < floor) { s.hat.y = floor; s.hatV.set(0, 0, 0); }
        }
        E.set(s.spin, a.yaw, s.spin * .6);
        M.compose(s.hat, Q.setFromEuler(E), ONE);
        put(hatMesh, M, shadeColor);
      }

      // Arms follow the weapon, which follows the aim.
      const w = WEAPONS[a.weapon], pistol = w.slot === 2, knife = w.kind === 'knife', nade = w.kind === 'nade';
      const reload = a.reload ? Math.sin(Math.min(1, (t - a.reload.start) / (a.reload.end - a.reload.start)) * Math.PI) : 0;
      const kick = Math.max(0, 1 - (t - s.shotAt) / .09);
      const shoulderY = hipY + .44;
      const ox = pistol ? .06 : knife || nade ? .24 : .11, oz = pistol ? -.42 : knife ? -.30 : nade ? .02 : -.26, oy = nade ? .14 : knife ? -.24 : pistol ? -.02 : -.10;
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      grip.set(ox, shoulderY + oy * cp - oz * sp - reload * .1, oy * sp + oz * cp + kick * .05);
      if (kneel) grip.set(.1, hipY - .25, -.42);
      if (dead) grip.set(.34, shoulderY - .42, -.06);
      E.set(pitch - reload * .5 + kick * .07, 0, reload * .5);
      hand.compose(grip, Q.setFromEuler(E), ONE);
      const gunId = a.weapon, model = VM.MODELS[gunId] || VM.NADE_MODELS[gunId];
      if (!dead && !kneel) {
        M.multiplyMatrices(root, hand);
        put(guns[gunKind(gunId)], M, shadeColor);
        s.muzzle.set(0, model.muzzle[1], -model.muzzle[2]).applyMatrix4(M);
      } else s.muzzle.set(a.x, a.y + 1.2, a.z);
      if (model.left) support.set(model.left[0], model.left[1] - .02, -model.left[2]).applyMatrix4(hand);
      else support.set(-.24, shoulderY - .5, -.08);
      if (reload) support.lerp(v.set(.02, hipY + .06, -.2), reload);
      if (kneel) support.set(-.1, hipY - .25, -.42 + Math.sin(t * 14) * .02);
      if (dead) support.set(-.34, shoulderY - .42, -.06);
      for (const lr of [-1, 1]) {
        shoulder.set(lr * .235, shoulderY, lean * .28);
        const target = lr > 0 ? grip : support;
        joint(shoulder, target, UPPER, FORE, lr > 0 ? ELBOW_R : ELBOW_L, elbow);
        segment(meshes.upperArm, shoulder, elbow, clothColor);
        segment(meshes.forearm, elbow, target, clothColor);
      }

      // Contact shadow, offset along the sun.
      const floor = Map3.floorY(a.x, a.z) ?? a.y, under = a.y - floor > .8 ? a.y : floor;
      M.compose(v.set(a.x - Art.SUN[0] * .24, under + .025, a.z - Art.SUN[2] * .24), Q.identity(), scaleV.set(.95 + fall * .5, 1, .95 + fall * .5));
      put(blobs, M);
      if (!dead && t - s.shotAt < .045 && !w.silenced) {
        M.compose(s.muzzle, Q.setFromEuler(E.set(0, a.yaw, s.shotAt * 91)), ONE);
        put(flashes, M);
      }
    }

    /* v: { actors, hidden (actor whose eyes we use), drops, nades, bomb } */
    function update(t, dt, view) {
      for (const name of Object.keys(used)) used[name] = 0;
      for (const a of view.actors) if (a !== view.hidden) pose(a, state[a.id], t, dt);
      for (const d of view.drops) {
        const kind = gunKind(d.id);
        M.compose(v.set(d.x, d.y + .035, d.z), Q.setFromEuler(E.set(0, d.no * 2.4, Math.PI / 2, 'YXZ')), ONE);
        put(guns[kind], M, shadeColor.setRGB(1, 1, 1));
      }
      for (const n of view.nades) {
        M.compose(v.set(n.x, n.y, n.z), Q.setFromEuler(E.set((t - n.born) * 9, (t - n.born) * 4, 0)), scaleV.set(1.5, 1.5, 1.5));
        put(guns.he, M, shadeColor.setRGB(1, 1, 1));
      }
      for (const mesh of [...Object.values(meshes), ...Object.values(guns), blobs, flashes]) {
        mesh.count = used[mesh.name] || 0;
        used[mesh.name] = 0;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      const bomb = view.bomb;
      c4.visible = !!bomb && (bomb.state === 'planted' || bomb.state === 'dropped' || bomb.state === 'defused');
      if (c4.visible) c4.position.set(bomb.x, bomb.y + .005, bomb.z);
      lamp.visible = bomb?.state === 'planted' && t - blinkAt < .09;
    }
    const shot = (id, t) => { state[id].shotAt = t; };
    const flinch = (id, zone, t) => { state[id].flinchAt = t; state[id].zone = zone; };
    const blink = t => { blinkAt = t; };
    const muzzle = (id, out) => out.copy(state[id].muzzle);
    const reset = () => { for (const s of state) { s.deadAt = -1; s.shotAt = s.flinchAt = -9; } };
    // Every mesh filled once, so shaders compile behind the loading card.
    function prewarm(fn) {
      const all = [...Object.values(meshes), ...Object.values(guns), blobs, flashes];
      M.makeTranslation(0, 1, 26);
      for (const mesh of all) { mesh.setMatrixAt(0, M); mesh.count = 1; mesh.instanceMatrix.needsUpdate = true; }
      c4.visible = true; c4.position.set(0, 0, 26);
      fn();
      for (const mesh of all) { mesh.setMatrixAt(0, ZERO); mesh.count = 0; mesh.instanceMatrix.needsUpdate = true; }
      c4.visible = false;
    }
    return { update, shot, flinch, blink, muzzle, reset, prewarm };
  }

  globalThis.ArenaOperators = Object.freeze({ TEAM, KITS, create });
})();
