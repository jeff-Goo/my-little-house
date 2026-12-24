/* World effects: tracers, brass, impact dust, sparks and bullet holes. Fixed pools, no per-frame allocation. */
(() => {
  'use strict';
  const Art = globalThis.ArenaArt;

  function create(THREE, scene, atlas) {
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), S = new THREE.Vector3(),
      A = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1), ZERO = new THREE.Matrix4().makeScale(0, 0, 0), facing = new THREE.Quaternion();
    function pool(name, geometry, material, count) {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.name = name;
      mesh.frustumCulled = false;
      for (let i = 0; i < count; i++) mesh.setMatrixAt(i, ZERO);
      scene.add(mesh);
      const items = Array.from({ length: count }, () => ({ life: 0, age: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), size: 1, length: 1 }));
      let next = 0;
      return { mesh, items, take() { const i = next; next = (next + 1) % count; items[i].age = 0; return [items[i], i]; } };
    }
    const cellPlane = (name, size) => {
      const g = new THREE.PlaneGeometry(size, size), [u0, v0, u1, v1] = Art.rect(name), uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) ? u1 : u0, uv.getY(i) ? v1 : v0);
      return g;
    };
    const glow = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false };
    const tracers = pool('tracers', new THREE.BoxGeometry(.018, .018, 1), new THREE.MeshBasicMaterial({ color: 0xffd58a, opacity: .85, ...glow }), 16);
    const shells = pool('shells', new THREE.CylinderGeometry(.011, .011, .042, 8), new THREE.MeshBasicMaterial({ color: Art.linear(THREE, '#e2b04e') }), 24);
    const puffs = pool('puffs', cellPlane('puff', .34), new THREE.MeshBasicMaterial({ map: atlas, transparent: true, depthWrite: false, opacity: .9 }), 32);
    const sparks = pool('sparks', new THREE.BoxGeometry(.012, .012, .07), new THREE.MeshBasicMaterial({ color: 0xffd060, ...glow }), 48);
    const decals = pool('holes', cellPlane('hole', .14), new THREE.MeshBasicMaterial({ map: atlas, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4 }), 96);

    const scatter = (at, normal, count, speed, color) => {
      for (let n = 0; n < count; n++) {
        const [s] = sparks.take();
        s.life = .18 + Math.random() * .16; s.p.copy(at);
        s.v.set(normal.x + (Math.random() - .5) * 1.6, normal.y + Math.random() * .9, normal.z + (Math.random() - .5) * 1.6).multiplyScalar(speed);
        s.size = color;
      }
    };
    const N = new THREE.Vector3(), E = new THREE.Vector3();
    // shot from the sim; `muzzle` is the gun tip in world space.
    function shot(s, muzzle) {
      E.set(s.end[0], s.end[1], s.end[2]);
      const [tr] = tracers.take(), length = muzzle.distanceTo(E);
      tr.life = .07; tr.p.copy(muzzle); tr.v.copy(E).sub(muzzle).normalize();
      tr.q.setFromUnitVectors(Z, tr.v); tr.length = length; tr.size = s.weapon === 'awp' ? 2 : 1;
      if (s.wall) {
        N.set(s.wall.normal[0], s.wall.normal[1], s.wall.normal[2]);
        const [hole, i] = decals.take();
        hole.life = 1e9;
        Q.setFromUnitVectors(Z, N);
        M.compose(V.copy(E).addScaledVector(N, .012), Q, S.setScalar(s.weapon === 'awp' ? 1.7 : 1));
        decals.mesh.setMatrixAt(i, M);
        decals.mesh.instanceMatrix.needsUpdate = true;
        for (let k = 0; k < 3; k++) {
          const [p] = puffs.take();
          p.life = .42 + k * .08; p.p.copy(E).addScaledVector(N, .06 + k * .05);
          p.v.set(N.x * .5 + (Math.random() - .5) * .3, N.y * .5 + .25, N.z * .5 + (Math.random() - .5) * .3);
          p.size = .5 + k * .25;
        }
        scatter(E, N, 3, 2.4, 1);
      } else if (s.hit) {
        N.copy(tr.v).multiplyScalar(-1);
        const head = s.hit.zone === 'head';
        scatter(E, N, head ? 14 : 5, head ? 4.2 : 2, head ? 1.8 : 1);
        const [p] = puffs.take();
        p.life = .3; p.p.copy(E); p.v.set(0, .3, 0); p.size = head ? 1 : .7;
      }
    }
    function shell(port, right) {
      const [s] = shells.take();
      s.life = .8; s.p.copy(port);
      s.v.copy(right).multiplyScalar(1.6 + Math.random() * .7); s.v.y += 1.5 + Math.random() * .6;
      s.q.setFromEuler(new THREE.Euler(Math.random() * 3, Math.random() * 3, 1.5));
    }
    const spin = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, .3, 0).normalize(), .35);
    function step(poolItem, dt, fn) {
      const { mesh, items } = poolItem;
      let changed = false;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.life <= 0) continue;
        it.age += dt;
        if (it.age >= it.life) { it.life = 0; mesh.setMatrixAt(i, ZERO); } else { fn(it, dt); mesh.setMatrixAt(i, M); }
        changed = true;
      }
      if (changed) mesh.instanceMatrix.needsUpdate = true;
    }
    const tracerStep = it => {
      const k = it.age / it.life, len = Math.min(it.length, 7), head = Math.min(it.length, len * .5 + k * it.length);
      A.copy(it.p).addScaledVector(it.v, Math.max(0, head - len * .5));
      M.compose(A, it.q, S.set(it.size * (1 - k * .5), it.size * (1 - k * .5), Math.min(len, head)));
    };
    const shellStep = (it, dt) => {
      it.v.y -= 9.8 * dt; it.p.addScaledVector(it.v, dt); it.q.multiply(spin);
      M.compose(it.p, it.q, S.setScalar(1));
    };
    const puffStep = (it, dt) => {
      it.p.addScaledVector(it.v, dt);
      const k = it.age / it.life;
      M.compose(it.p, facing, S.setScalar(it.size * (.45 + k) * (1 - k * k)));
    };
    const sparkStep = (it, dt) => {
      it.v.y -= 9 * dt; it.p.addScaledVector(it.v, dt);
      N.copy(it.v).normalize(); Q.setFromUnitVectors(Z, N);
      M.compose(it.p, Q, S.setScalar(it.size * (1 - it.age / it.life)));
    };
    // ------------------------------------------------ smoke: soft billboards on the sim's own spheres
    const puffMap = Art.texture(THREE, Art.canvas(128, 128, (g, w, h, rnd) => {
      for (let i = 0; i < 46; i++) {
        const a = rnd() * 6.3, d = Math.sqrt(rnd()) * 34, x = 64 + Math.cos(a) * d, y = 64 + Math.sin(a) * d, r = 14 + rnd() * 16;
        const grad = g.createRadialGradient(x, y, 0, x, y, r), tone = 200 + Math.floor(rnd() * 55);
        grad.addColorStop(0, `rgba(${tone},${tone},${tone},.34)`); grad.addColorStop(1, `rgba(${tone},${tone},${tone},0)`);
        g.fillStyle = grad; g.fillRect(x - r, y - r, r * 2, r * 2);
      }
    }, 23), false);
    const PER = 6, CLOUD = 14 * PER;
    const cloud = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: puffMap, color: Art.linear(THREE, '#d8d2c8'),
      transparent: true, depthWrite: false, opacity: .9 }), CLOUD * 5);
    cloud.name = 'smoke-cloud'; cloud.frustumCulled = false; cloud.count = 0; cloud.renderOrder = 2;
    scene.add(cloud);
    const shade = new THREE.Color(), roll = new THREE.Quaternion(), AXIS = new THREE.Vector3(0, 0, 1);
    for (let i = 0; i < CLOUD * 5; i++) cloud.setColorAt(i, shade.setScalar(.82 + (i * 37 % 19) / 100));
    // scale(smoke, t) comes from the sim, so pictures and sight agree.
    function smoke(smokes, t, camera, scale) {
      let n = 0;
      for (let k = 0; k < smokes.length && k < 5; k++) {
        const s = smokes[k], size = scale(s, t);
        if (!size) continue;
        for (let j = 0; j < s.spheres.length; j++) {
          const q = s.spheres[j];
          for (let i = 0; i < PER; i++) {
            const h = (j * 31 + i * 17) % 101, spread = i ? .55 : 0, swirl = t * .12 + h;
            V.set(q.x + Math.cos(swirl + i * 1.26) * q.r * spread * size, q.y + ((h % 9) - 4) * .1 * (i ? 1 : 0), q.z + Math.sin(swirl + i * 1.26) * q.r * spread * size);
            let cut = 1;
            for (const hole of s.holes) if (t < hole.until) cut = Math.min(cut, Math.max(0, (Math.hypot(V.x - hole.x, V.y - hole.y, V.z - hole.z) - hole.r * .7) / hole.r));
            Q.copy(camera.quaternion).multiply(roll.setFromAxisAngle(AXIS, h + t * (h % 2 ? .07 : -.07)));
            cloud.setMatrixAt(n++, M.compose(V, Q, S.setScalar(q.r * size * (i ? .72 : 1) * cut)));
          }
        }
      }
      cloud.count = n;
      cloud.instanceMatrix.needsUpdate = true;
    }
    // ------------------------------------------------ bursts
    const up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3();
    // Stardust for an eliminated operator.
    function burst(x, y, z) {
      at.set(x, y, z);
      scatter(at, up, 16, 2.6, 2);
    }
    function blast(x, y, z, big = false) {
      at.set(x, y + .2, z);
      scatter(at, up, big ? 48 : 30, big ? 9 : 5.5, big ? 4 : 2.2);
      for (let i = 0; i < (big ? 24 : 12); i++) {
        const [p] = puffs.take(), a = i * 2.4;
        p.life = (big ? 1.4 : .8) + Math.random() * .3; p.p.set(x + Math.cos(a) * .2, y + .2 + Math.random() * .3, z + Math.sin(a) * .2);
        p.v.set(Math.cos(a) * (big ? 4 : 2.2), .4 + Math.random() * (big ? 2.5 : 1.2), Math.sin(a) * (big ? 4 : 2.2));
        p.size = (big ? 5 : 2.4) * (.7 + Math.random() * .5);
      }
    }
    function update(dt, camera) {
      facing.copy(camera.quaternion);
      step(tracers, dt, tracerStep); step(shells, dt, shellStep); step(puffs, dt, puffStep); step(sparks, dt, sparkStep);
    }
    function clear() {
      cloud.count = 0;
      for (const p of [tracers, shells, puffs, sparks, decals]) {
        p.items.forEach((it, i) => { it.life = 0; p.mesh.setMatrixAt(i, ZERO); });
        p.mesh.instanceMatrix.needsUpdate = true;
      }
    }
    return { shot, shell, update, clear, smoke, burst, blast, cloud };
  }

  globalThis.ArenaFx = Object.freeze({ create });
})();
