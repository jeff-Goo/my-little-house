/* Bursts of little boxes from one fixed pool: splashes, melon juice, bonk stars, boost streaks and
   confetti. Nothing is allocated after create(). */
(() => {
  'use strict';
  // count, speed out, speed up, gravity, seconds, size [w, h, d], colours
  const KINDS = Object.freeze({
    splash: [34, 3.6, 7, 18, 0.9, [0.17, 0.17, 0.17], ['#ffffff', '#bdf4ff', '#55dbe8']],
    juice: [30, 4.5, 5, 16, 0.8, [0.2, 0.2, 0.2], ['#ff4d6d', '#ff7e93', '#ff4d6d', '#2a1a12', '#3ea544']],
    stars: [12, 2.6, 3.5, 6, 0.7, [0.22, 0.22, 0.07], ['#ffe23a', '#ffb300', '#ffffff']],
    wind: [5, 0.6, 0.4, 0, 0.28, [0.05, 0.05, 1.1], ['#ffffff', '#d8fbff']],
    confetti: [110, 6, 10, 7, 2.6, [0.18, 0.02, 0.28], ['#ff5d5d', '#ffd93d', '#5fd068', '#4ec3f7', '#9b7bea', '#ff7eb6']],
  });

  function create(THREE, scene, size = 480) {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), size);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const at = new Float32Array(size * 3), speed = new Float32Array(size * 3), box = new Float32Array(size * 3),
      life = new Float32Array(size), span = new Float32Array(size), fall = new Float32Array(size), spin = new Float32Array(size);
    const colours = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v[6].map(c => new THREE.Color(c))]));
    const matrix = new THREE.Matrix4(), place = new THREE.Vector3(), turn = new THREE.Quaternion(), euler = new THREE.Euler(),
      scale = new THREE.Vector3(), none = new THREE.Matrix4().makeScale(0, 0, 0);
    let next = 0, alive = 0;
    for (let i = 0; i < size; i++) { mesh.setMatrixAt(i, none); mesh.setColorAt(i, colours.splash[0]); }

    function burst(kind, x, y, z, amount = 1) {
      const spec = KINDS[kind];
      if (!spec) return;
      const [count, out, up, gravity, seconds, shape] = spec;
      for (let n = Math.ceil(count * amount); n > 0; n--) {
        const i = next, a = Math.random() * Math.PI * 2, r = Math.random();
        next = (next + 1) % size;
        at[i * 3] = x + (kind === 'wind' ? (Math.random() - 0.5) * 1.4 : 0);
        at[i * 3 + 1] = y + (kind === 'wind' ? Math.random() * 1.6 : 0);
        at[i * 3 + 2] = z;
        speed[i * 3] = Math.cos(a) * out * r;
        speed[i * 3 + 1] = up * (0.35 + Math.random() * 0.65);
        speed[i * 3 + 2] = kind === 'wind' ? -5 : Math.sin(a) * out * r;
        const k = 0.6 + Math.random() * 0.7;
        box[i * 3] = shape[0] * k; box[i * 3 + 1] = shape[1] * k; box[i * 3 + 2] = shape[2] * k;
        life[i] = span[i] = seconds * (0.7 + Math.random() * 0.3);
        fall[i] = gravity;
        spin[i] = kind === 'wind' ? 0 : (Math.random() - 0.5) * 14;
        mesh.setColorAt(i, colours[kind][n % colours[kind].length]);
      }
      mesh.instanceColor.needsUpdate = true;
    }

    function update(dt) {
      let moved = false;
      alive = 0;
      for (let i = 0; i < size; i++) {
        if (life[i] <= 0) continue;
        moved = true;
        life[i] -= dt;
        if (life[i] <= 0) { mesh.setMatrixAt(i, none); continue; }
        alive++;
        const j = i * 3;
        speed[j + 1] -= fall[i] * dt;
        // Confetti flutters down instead of dropping like a stone.
        if (fall[i] === 7 && speed[j + 1] < -1.6) speed[j + 1] = -1.6;
        at[j] += speed[j] * dt; at[j + 1] += speed[j + 1] * dt; at[j + 2] += speed[j + 2] * dt;
        const shrink = Math.min(1, life[i] / span[i] * 2.5), a = spin[i] * life[i];
        turn.setFromEuler(euler.set(a, a * 0.7, a * 0.4));
        matrix.compose(place.set(at[j], at[j + 1], at[j + 2]), turn, scale.set(box[j] * shrink, box[j + 1] * shrink, box[j + 2] * shrink));
        mesh.setMatrixAt(i, matrix);
      }
      if (moved) mesh.instanceMatrix.needsUpdate = true;
    }

    return { burst, update, alive: () => alive };
  }

  globalThis.DashFx = Object.freeze({ KINDS: Object.freeze(Object.keys(KINDS)), create });
})();
