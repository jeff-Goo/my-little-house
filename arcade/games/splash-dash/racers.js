/* Manor kids as racers: the same block proportions as the house's drawKid(), a team sash and six
   poolside hats. Every box of every racer is one instance of one mesh, posed each frame with no
   allocation. Needs physics.js for nothing but the state names it is handed. */
(() => {
  'use strict';
  const SKIN = '#ffc796', INK = '#16121c', LIPS = '#b0402a', HAIR = '#6b3a12', JEANS = '#2447c9', SHOE = '#6b3a12';
  const TEAM_TINT = Object.freeze({ boys: '#2f7bff', girls: '#ff5fa2', none: '#ffffff' });

  // [x, y, z, w, h, d, colour, roll]; hats and faces hang from the neck at y = 1.24.
  const HATS = Object.freeze({
    cap: [[0, 0.5, -0.02, 0.62, 0.16, 0.58, '#ffd23f'], [0, 0.45, 0.33, 0.42, 0.05, 0.24, '#ffb300'], [0, 0.61, 0, 0.14, 0.07, 0.14, '#ff6f61']],
    duck: [[0, 0.52, 0.27, 0.66, 0.14, 0.14, '#ffe23a'], [0, 0.52, -0.27, 0.66, 0.14, 0.14, '#ffe23a'], [0.29, 0.52, 0, 0.14, 0.14, 0.42, '#ffe23a'],
      [-0.29, 0.52, 0, 0.14, 0.14, 0.42, '#ffe23a'], [0, 0.72, 0.29, 0.24, 0.26, 0.22, '#ffe23a'], [0, 0.7, 0.45, 0.16, 0.07, 0.12, '#ff8a1f'],
      [-0.07, 0.78, 0.41, 0.04, 0.05, 0.02, INK], [0.07, 0.78, 0.41, 0.04, 0.05, 0.02, INK], [0, 0.66, -0.34, 0.16, 0.16, 0.1, '#ffe23a']],
    snorkel: [[0, 0.31, 0.275, 0.52, 0.04, 0.05, '#19c3d8'], [0, 0.45, 0.275, 0.52, 0.05, 0.05, '#19c3d8'], [-0.25, 0.38, 0.275, 0.05, 0.19, 0.05, '#19c3d8'],
      [0.25, 0.38, 0.275, 0.05, 0.19, 0.05, '#19c3d8'], [0, 0.38, 0.27, 0.05, 0.14, 0.04, '#19c3d8'], [0.33, 0.5, 0, 0.09, 0.62, 0.09, '#ff7a1a'],
      [0.33, 0.83, -0.03, 0.12, 0.1, 0.18, '#ff7a1a'], [0.26, 0.17, 0.22, 0.2, 0.07, 0.08, '#ff7a1a']],
    shark: [[0, 0.52, -0.01, 0.64, 0.18, 0.58, '#7d93a8'], [0, 0.26, -0.29, 0.62, 0.46, 0.08, '#7d93a8'], [0, 0.68, -0.06, 0.09, 0.14, 0.34, '#66798c'],
      [0, 0.81, -0.12, 0.09, 0.14, 0.22, '#66798c'], [0, 0.93, -0.17, 0.09, 0.12, 0.11, '#66798c'], [-0.2, 0.43, 0.29, 0.09, 0.09, 0.04, '#ffffff'],
      [0, 0.43, 0.29, 0.09, 0.09, 0.04, '#ffffff'], [0.2, 0.43, 0.29, 0.09, 0.09, 0.04, '#ffffff']],
    melon: [[0, 0.54, 0, 0.68, 0.24, 0.62, '#3ea544'], [0, 0.69, 0, 0.5, 0.1, 0.46, '#3ea544'], [-0.18, 0.62, 0, 0.07, 0.26, 0.64, '#1d6b31'],
      [0.18, 0.62, 0, 0.07, 0.26, 0.64, '#1d6b31'], [0, 0.44, 0.3, 0.7, 0.07, 0.08, '#ff4d6d'], [0, 0.78, 0, 0.08, 0.1, 0.08, '#7a4b1e']],
    shower: [[0, 0.54, -0.01, 0.74, 0.2, 0.66, '#fff4fa'], [0, 0.69, -0.01, 0.54, 0.14, 0.48, '#fff4fa'], [0, 0.45, 0, 0.76, 0.05, 0.68, '#ff7eb6'],
      [-0.2, 0.72, 0.2, 0.09, 0.09, 0.09, '#ff7eb6'], [0.22, 0.66, 0.28, 0.09, 0.09, 0.09, '#ff7eb6'], [0.05, 0.77, -0.1, 0.09, 0.05, 0.09, '#ff7eb6']],
  });
  // Body groups: 0 torso, 1 head, 2 left leg, 3 right leg, 4 left arm, 5 right arm.
  const GROUPS = 6;
  function parts(racer) {
    const shirt = racer.shirt, out = [];
    const add = (g, x, y, z, w, h, d, c, roll = 0) => out.push({ g, x, y, z, w, h, d, c, roll });
    add(0, 0, 0.92, 0, 0.58, 0.62, 0.34, shirt);
    if (racer.team !== 'none') {
      for (const z of [0.18, -0.18]) add(0, 0, 0.93, z, 0.13, 0.72, 0.025, TEAM_TINT[racer.team], z > 0 ? 0.68 : -0.68);
      add(0, 0.2, 0.69, 0.2, 0.17, 0.12, 0.03, '#ffd23f');
    }
    add(1, 0, 0.26, 0, 0.56, 0.52, 0.5, SKIN);
    add(1, -0.12, 0.3, 0.26, 0.07, 0.1, 0.02, INK);
    add(1, 0.12, 0.3, 0.26, 0.07, 0.1, 0.02, INK);
    add(1, 0, 0.15, 0.26, 0.16, 0.04, 0.02, LIPS);
    add(1, 0, 0.45, -0.05, 0.6, 0.14, 0.52, HAIR);
    add(1, 0, 0.24, -0.27, 0.58, 0.34, 0.06, HAIR);
    for (const [x, y, z, w, h, d, c] of HATS[racer.hat] || HATS.cap) add(1, x, y, z, w, h, d, c);
    for (const g of [2, 3]) { add(g, 0, -0.275, 0, 0.2, 0.55, 0.22, JEANS); add(g, 0, -0.55, 0.04, 0.22, 0.16, 0.3, SHOE); }
    for (const g of [4, 5]) { add(g, 0, -0.24, 0, 0.2, 0.48, 0.22, shirt); add(g, 0, -0.52, 0.02, 0.21, 0.16, 0.24, SKIN); }
    return out;
  }

  function create(THREE, scene, options = {}) {
    const CAPACITY = 320, SLOTS = 6;
    const box = new THREE.BoxGeometry(1, 1, 1);
    const bulk = (material, count, geometry = box) => {
      const m = new THREE.InstancedMesh(geometry, material, count);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.count = 0;
      scene.add(m);
      return m;
    };
    const solid = bulk(new THREE.MeshLambertMaterial(), CAPACITY);
    const ghost = bulk(new THREE.MeshLambertMaterial({ color: '#bff4ff', transparent: true, opacity: 0.38, depthWrite: false }), 48);
    const bubbles = bulk(new THREE.MeshPhongMaterial({ color: '#d6fbff', transparent: true, opacity: 0.35, shininess: 120, depthWrite: false }),
      SLOTS, new THREE.SphereGeometry(1.15, 16, 12));
    const pointer = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.34, 4), new THREE.MeshLambertMaterial({ color: '#ffe23a', emissive: '#8a6a00' }));
    pointer.rotation.x = Math.PI;
    pointer.visible = false;
    scene.add(pointer);

    const people = new Map();         // slot -> look and animation memory
    let ghostBody = null;
    const groups = Array.from({ length: GROUPS }, () => new THREE.Matrix4());
    const root = new THREE.Matrix4(), step = new THREE.Matrix4(), out = new THREE.Matrix4(), at = new THREE.Vector3(),
      size = new THREE.Vector3(), turn = new THREE.Quaternion(), euler = new THREE.Euler(), colour = new THREE.Color();
    const move = (m, x, y, z) => m.multiply(step.makeTranslation(x, y, z));
    const swing = (m, rx, ry = 0, rz = 0) => m.multiply(step.makeRotationFromEuler(euler.set(rx, ry, rz)));

    // A name tag, drawn once per race.
    function tag(racer) {
      const canvas = options.document?.createElement('canvas') ?? globalThis.document?.createElement('canvas');
      const c = canvas?.getContext?.('2d');
      if (!c) return null;
      canvas.width = 256; canvas.height = 64;
      c.font = 'bold 30px "PingFang SC", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.lineWidth = 7;
      c.strokeStyle = '#08303c';
      c.strokeText(racer.name, 128, 32, 244);
      c.fillStyle = TEAM_TINT[racer.team] || '#ffffff';
      c.fillText(racer.name, 128, 32, 244);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), depthWrite: false }));
      sprite.scale.set(2, 0.5, 1);
      scene.add(sprite);
      return sprite;
    }
    const memory = () => ({ walk: 0, squash: 0, spin: 0, air: false, x: 0, z: 0 });
    function drop(person) {
      if (!person.tag) return;
      scene.remove(person.tag);
      person.tag.material.map.dispose();
      person.tag.material.dispose();
    }
    // racers: [{ slot, name, shirt, hat, team }]
    function setField(racers) {
      const key = r => [r.name, r.shirt, r.hat, r.team].join();
      const seen = new Set();
      for (const r of racers) {
        seen.add(r.slot);
        const old = people.get(r.slot);
        if (old?.key === key(r)) continue;
        if (old) drop(old);
        people.set(r.slot, { key: key(r), parts: parts(r).map(p => ({ ...p, c: new THREE.Color(p.c) })), tag: tag(r), ...memory() });
      }
      for (const [slot, person] of people) if (!seen.has(slot)) { drop(person); people.delete(slot); }
    }

    // Fill the six group matrices for one racer at `p` = { x, y, z, yaw, st, posture, punching }.
    function pose(p, m, dt, time) {
      const moved = Math.hypot(p.x - m.x, p.z - m.z);
      m.x = p.x; m.z = p.z;
      if (moved < 2) m.walk += moved * 2.4;
      const pace = Math.min(1, moved / Math.max(dt, 1e-3) / 4);
      const airborne = p.st === 'air' || p.st === 'dive' || p.st === 'tumble';
      if (m.air && !airborne) m.squash = 1;
      m.air = airborne;
      m.squash = Math.max(0, m.squash - dt * 6);
      m.spin = p.st === 'tumble' ? m.spin + dt * 13 : 0;

      const s = Math.sin(m.walk) * pace;
      let drop = 0, lean = pace * 0.12, legL = s * 0.9, legR = -s * 0.9, armL = -s, armR = s, spread = 0.06, flatten = 0, hop = 0, head = 0;
      if (p.st === 'air') { legL = -0.6; legR = -0.25; armL = armR = -2.5 + Math.sin(time * 14) * 0.5; spread = 0.45; }
      else if (p.st === 'skid') { drop = 0.45; lean = -0.55; legL = -1.4; legR = -1.25; armL = armR = 0.9; }
      else if (p.st === 'dive' || p.st === 'slide') { flatten = 1; armL = armR = -2.95; legL = legR = 0.15; head = -0.9; }
      else if (p.st === 'bubble') { armL = armR = -2.8; spread = 0.7; legL = -0.7; legR = 0.3; }
      else if (p.st === 'rope') { armL = armR = -3.05; legL = -0.8; legR = -0.5; spread = 0; }
      else if (p.st === 'tumble') { armL = armR = -1.5; legL = -0.6; legR = 0.6; spread = 1.35; }
      else if (p.st === 'done') {
        hop = Math.abs(Math.sin(time * 6)) * 0.35;
        armL = -2.7 + Math.sin(time * 9) * 0.45; armR = -2.7 - Math.sin(time * 9) * 0.45; spread = 0.5; legL = legR = 0;
      }
      if (p.posture === 2 && (p.st === 'run' || p.st === 'air')) {
        flatten = 1; head = -1.1; armL = -2.4 + s * 0.6; armR = -2.4 - s * 0.6; legL = s * 0.35; legR = -s * 0.35;
      } else if (p.posture === 1 && p.st === 'run') {
        drop = 0.4; lean = 0.55; head = -0.45; legL = -1.2 + s * 0.45; legR = -1.2 - s * 0.45; armL = -0.5 - s * 0.6; armR = -0.5 + s * 0.6;
      }
      let jab = 0;
      if (p.punching) { armR = -1.57; jab = 0.38; lean += 0.12; }

      const squash = m.squash * m.squash;
      root.makeTranslation(p.x, p.y + hop, p.z);
      swing(root, 0, p.yaw, 0);
      root.multiply(step.makeScale(1 + squash * 0.18, 1 - squash * 0.24, 1 + squash * 0.18));
      if (m.spin) { move(root, 0, 0.9, 0); swing(root, m.spin, 0, Math.sin(m.spin * 0.6) * 0.5); move(root, 0, -0.9, 0); }
      if (flatten) { move(root, 0, 0.24, -0.85); swing(root, Math.PI / 2); }

      // Torso leans about the hips; head and arms ride on it.
      groups[0].copy(root);
      move(groups[0], 0, 0.62 - drop, 0);
      swing(groups[0], lean);
      move(groups[0], 0, -0.62, 0);
      groups[1].copy(groups[0]);
      move(groups[1], 0, 1.24, 0);
      swing(groups[1], head - (p.st === 'skid' ? lean : 0), 0, 0);
      for (let i = 0; i < 2; i++) {
        const side = i ? 1 : -1, leg = groups[2 + i], arm = groups[4 + i];
        leg.copy(root);
        move(leg, side * 0.15, 0.62 - drop, 0);
        swing(leg, i ? legR : legL, 0, side * spread * 0.45);
        arm.copy(groups[0]);
        move(arm, side * 0.39, 1.18, i ? jab : 0);
        swing(arm, i ? armR : armL, 0, side * spread);
      }
    }

    let filled = 0, ghosts = 0, floating = 0;
    function draw(mesh, person, count, tint) {
      for (let i = 0; i < person.parts.length && count < mesh.instanceMatrix.count; i++, count++) {
        const part = person.parts[i];
        turn.setFromEuler(euler.set(0, 0, part.roll));
        out.compose(at.set(part.x, part.y, part.z), turn, size.set(part.w, part.h, part.d));
        out.premultiply(groups[part.g]);
        mesh.setMatrixAt(count, out);
        if (tint) mesh.setColorAt(count, part.c);
      }
      return count;
    }

    // Colour storage is made up front so the shader is compiled with it.
    solid.setColorAt(0, colour.set('#ffffff'));

    return {
      setField,
      update(dt, time, positions, mySlot, shade) {
        filled = ghosts = floating = 0;
        pointer.visible = false;
        for (const person of people.values()) if (person.tag) person.tag.visible = false;
        for (let i = 0; i < positions.length; i++) {
          const p = positions[i], person = people.get(p.slot);
          if (!person) continue;
          pose(p, person, dt, time);
          filled = draw(solid, person, filled, true);
          const low = p.posture === 2 || p.st === 'slide' || p.st === 'dive' ? 1.1 : p.posture === 1 ? 1.75 : 2.5;
          if (person.tag) {
            person.tag.visible = p.slot !== mySlot;
            person.tag.position.set(p.x, p.y + low, p.z);
          }
          if (p.slot === mySlot) {
            pointer.visible = true;
            pointer.position.set(p.x, p.y + low + Math.sin(time * 4) * 0.07, p.z);
            pointer.rotation.y = time * 2;
          }
          if (p.st === 'bubble') {
            out.compose(at.set(p.x, p.y + 0.9, p.z), turn.identity(), size.set(1, 1 + Math.sin(time * 10) * 0.05, 1));
            bubbles.setMatrixAt(floating++, out);
          }
        }
        if (shade) {
          ghostBody ||= { parts: parts({ shirt: '#ffffff', team: 'none', hat: 'cap' }).map(p => ({ ...p, c: null })), ...memory() };
          pose({ ...shade, st: 'run', posture: 0 }, ghostBody, dt, time);
          ghosts = draw(ghost, ghostBody, 0, false);
        }
        solid.count = filled;
        ghost.count = ghosts;
        bubbles.count = floating;
        solid.instanceMatrix.needsUpdate = ghost.instanceMatrix.needsUpdate = bubbles.instanceMatrix.needsUpdate = true;
        solid.instanceColor.needsUpdate = true;
      },
      counts: () => ({ parts: filled, ghost: ghosts, racers: people.size }),
    };
  }

  globalThis.DashRacers = Object.freeze({ HATS: Object.freeze(Object.keys(HATS)), create, parts });
})();
