/* The regulars at the table: manor blocky folk in sculpted animal masks, their chairs, lanterns
   and chamber pips, plus your own sleeves and hands. Local seats: 0 you, 1 left, 2 across, 3 right. */
(() => {
  'use strict';
  const SKIN = '#ffc796', DARK = '#2b1a12';
  const EYE = { fox: '#ffd45a', wolf: '#bfe6ff', owl: '#ffb52e', crow: '#ff5a48' };
  const HALF = Math.PI / 2, SCALE = 0.86;

  const shade = (hex, k) => '#' + [1, 3, 5].map(i => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k)))
    .toString(16).padStart(2, '0')).join('');
  const hexOr = (v, fallback) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : fallback);

  // A lip ribbon reshaped every frame: width, how far open, curve (+ smile) and a lopsided skew.
  const LIP = 9;
  function shapeMouth(mesh) {
    const { width, open, curve, skew } = mesh.userData.shape, at = mesh.geometry.attributes.position;
    for (let i = 0; i < LIP; i++) {
      const u = i / (LIP - 1) * 2 - 1, belly = 1 - u * u;
      const x = u * width / 2, y = curve * (u * u - 0.45) * 1.6 + skew * u;
      at.setXYZ(i * 2, x, y + 0.008 + open * belly * 0.35, 0);
      at.setXYZ(i * 2 + 1, x, y - 0.008 - open * belly * 0.65, 0);
    }
    at.needsUpdate = true;
  }
  function buildMouth(kit) {
    const { THREE } = kit, g = new THREE.BufferGeometry(), index = [];
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(LIP * 6), 3));
    for (let i = 0; i < LIP - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    g.setIndex(index);
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: kit.col('#6e1c1a'), side: THREE.DoubleSide }));
    mesh.userData.shape = { width: 0.14, open: 0.004, curve: 0.012, skew: 0 };
    mesh.frustumCulled = false;
    shapeMouth(mesh);
    return mesh;
  }

  // Head and mask, origin at the centre of the 0.42 cube, face toward +z.
  function buildHead(kit, mask) {
    const { shapes: S, THREE } = kit;
    const b = kit.baker(), irisParts = kit.baker(), pupilParts = kit.baker(), Z = 0.215;
    b.add(S.box(0.42, 0.42, 0.42), SKIN);
    for (const s of [-1, 1]) b.add(S.box(0.07, 0.04, 0.006), '#f08a78', { p: [s * 0.14, -0.085, Z] });   // rosy cheeks
    let eyeY = 0, mouthY = -0.148;
    const eyeAt = (x, y, z, w = 0.072, h = 0.034, round = false) => {
      eyeY = y;
      for (const s of [-1, 1]) {
        if (round) {
          irisParts.add(S.cyl(w / 2, w / 2, 0.012, 16), '#ffffff', { p: [s * x, 0, z], r: [HALF, 0, 0] }, 'glow');
          b.add(S.cyl(w / 2 + 0.013, w / 2 + 0.013, 0.01, 16), '#150c0a', { p: [s * x, y, z - 0.008], r: [HALF, 0, 0] });
          pupilParts.add(S.cyl(w * 0.2, w * 0.2, 0.006, 10), '#160b08', { p: [s * x, 0, z + 0.008], r: [HALF, 0, 0] }, 'glow');
        } else {
          irisParts.add(S.box(w, h, 0.012), '#ffffff', { p: [s * x, 0, z] }, 'glow');
          b.add(S.box(w + 0.03, h + 0.03, 0.01), '#150c0a', { p: [s * x, y, z - 0.008] });
          pupilParts.add(S.box(w * 0.26, h * 0.8, 0.006), '#160b08', { p: [s * x, 0, z + 0.008] }, 'glow');
        }
      }
    };
    let brow, browColor;
    if (mask === 'fox') {
      const fur = '#c4561f', deep = '#9c3f14', cream = '#f6ead4';
      b.add(S.box(0.45, 0.27, 0.07), fur, { p: [0, 0.075, Z] });
      b.add(S.box(0.45, 0.1, 0.43), fur, { p: [0, 0.23, -0.005] });
      for (const s of [-1, 1]) {
        b.add(S.cone(0.105, 0.27, 4), fur, { p: [s * 0.15, 0.4, 0.02], r: [-0.08, Math.PI / 4, -s * 0.22] });
        b.add(S.cone(0.062, 0.2, 4), cream, { p: [s * 0.15, 0.388, 0.066], r: [-0.08, Math.PI / 4, -s * 0.22] });
        b.add(S.cone(0.034, 0.13, 4), DARK, { p: [s * 0.148, 0.38, 0.098], r: [-0.08, Math.PI / 4, -s * 0.22] });
        for (let i = 0; i < 3; i++) b.add(S.cone(0.078 - i * 0.014, 0.2 - i * 0.035, 4), i === 1 ? '#fffaf0' : cream,
          { p: [s * (0.2 + i * 0.012), -0.005 - i * 0.055, Z + 0.015 - i * 0.006], r: [0, 0, s * (1.85 + i * 0.28)], s: [1, 1, 0.45] });
        for (const k of [-1, 0, 1]) b.add(S.box(0.14, 0.004, 0.004), '#fff6e4',
          { p: [s * 0.145, -0.058 + k * 0.022, Z + 0.1], r: [0, s * 0.3, s * k * 0.17] });
        b.add(S.box(0.035, 0.2, 0.36), deep, { p: [s * 0.225, 0.08, 0.01] });
      }
      b.add(S.cone(0.115, 0.23, 4), cream, { p: [0, -0.055, Z + 0.11], r: [HALF, Math.PI / 4, 0], s: [1.15, 1, 0.8] });
      b.add(S.box(0.1, 0.05, 0.15), fur, { p: [0, 0.005, Z + 0.09], r: [0.34, 0, 0] });
      b.add(S.gem(0.04), DARK, { p: [0, -0.05, Z + 0.23] }, 'lacquer');
      b.add(S.gem(0.036), '#ffb13d', { p: [0, 0.195, Z + 0.042], s: [0.8, 1.3, 0.5] }, 'lacquer');
      b.add(S.torus(0.036, 0.007, 14), '#d9ac4a', { p: [0, 0.195, Z + 0.042], s: [0.85, 1.35, 1] }, 'metal');
      eyeAt(0.11, 0.075, Z + 0.048, 0.08, 0.036);
      brow = 0.145; browColor = '#7a2c10';
    } else if (mask === 'wolf') {
      const fur = '#767c8a', pale = '#c9ced8', night = '#4c5260';
      b.add(S.box(0.45, 0.28, 0.07), fur, { p: [0, 0.07, Z] });
      b.add(S.box(0.46, 0.1, 0.44), '#585e6c', { p: [0, 0.23, -0.005] });
      for (let i = 0; i < 15; i++) {                                                // two layers of ruff
        const a = -0.27 * Math.PI + i / 14 * 1.54 * Math.PI, x = Math.cos(a) * 0.25, y = Math.sin(a) * 0.25 + 0.02;
        b.add(S.cone(0.055, i % 2 ? 0.18 : 0.12, 4), i % 2 ? fur : pale, { p: [x, y, 0.12], r: [0, 0, a - HALF] });
        b.add(S.cone(0.064, 0.19, 4), night, { p: [x * 1.04, y * 1.04, 0.05], r: [0, 0, a - HALF + 0.14] });
      }
      for (const s of [-1, 1]) {
        b.add(S.cone(0.095, 0.21, 4), '#585e6c', { p: [s * 0.155, 0.36, 0.04], r: [0, Math.PI / 4, -s * 0.3] });
        b.add(S.cone(0.045, 0.13, 4), '#c48a90', { p: [s * 0.155, 0.35, 0.09], r: [0, Math.PI / 4, -s * 0.3] });
        b.add(S.box(0.1, 0.03, 0.02), pale, { p: [s * 0.13, 0.02, Z + 0.042], r: [0, 0, s * 0.35] });
      }
      b.add(S.torus(0.03, 0.006, 14), '#e0b85a', { p: [0.222, 0.3, 0.07], r: [0, 0.3, 0] }, 'metal');
      b.add(S.box(0.16, 0.085, 0.2), fur, { p: [0, -0.015, Z + 0.11] });
      b.add(S.box(0.05, 0.02, 0.19), pale, { p: [0, 0.032, Z + 0.11] });
      b.add(S.box(0.12, 0.04, 0.17), pale, { p: [0, -0.075, Z + 0.1] });
      b.add(S.box(0.085, 0.05, 0.04), '#17131a', { p: [0, 0.012, Z + 0.23] }, 'lacquer');
      for (const s of [-1, 1]) b.add(S.cone(0.014, 0.05, 4), '#f5f0e6', { p: [s * 0.045, -0.078, Z + 0.175], r: [Math.PI, 0, 0] });
      eyeAt(0.11, 0.08, Z + 0.048, 0.072, 0.03);
      brow = 0.14; browColor = '#3c414d';
    } else if (mask === 'owl') {
      const feather = '#8a6038', cream = '#ead6ad', umber = '#6c4828';
      b.add(S.box(0.46, 0.34, 0.07), feather, { p: [0, 0.05, Z] });
      b.add(S.box(0.46, 0.1, 0.44), umber, { p: [0, 0.23, -0.005] });
      for (const s of [-1, 1]) {
        b.add(S.cyl(0.115, 0.115, 0.02, 16), cream, { p: [s * 0.108, 0.055, Z + 0.035], r: [HALF, 0, 0] });
        for (let i = 0; i < 12; i++) {                                              // facial-disc feather ring
          const a = i / 12 * Math.PI * 2;
          b.add(S.cone(0.022, 0.065, 4), i % 2 ? '#c9a874' : umber,
            { p: [s * 0.108 + Math.cos(a) * 0.118, 0.055 + Math.sin(a) * 0.118, Z + 0.038], r: [0, 0, a - HALF], s: [1, 1, 0.4] });
        }
        b.add(S.torus(0.093, 0.014, 24), '#d9ac4a', { p: [s * 0.108, 0.055, Z + 0.062] }, 'metal');
        for (let i = 0; i < 6; i++) b.add(S.ball(0.008, 6, 4), '#d9ac4a',                // spectacle chain
          { p: [s * (0.2 + i * 0.01), 0.03 - i * 0.033, Z + 0.05 - i * 0.012] }, 'metal');
        b.add(S.cone(0.07, 0.24, 4), umber, { p: [s * 0.215, 0.32, 0.05], r: [0, 0, -s * 0.75] });
        b.add(S.cone(0.045, 0.17, 4), cream, { p: [s * 0.255, 0.27, 0.07], r: [0, 0, -s * 1.05] });
        for (let i = 0; i < 3; i++) b.add(S.cone(0.03, 0.12, 4), i % 2 ? cream : feather,
          { p: [s * (0.07 + i * 0.062), 0.215 + i * 0.018, Z + 0.03], r: [0, 0, -s * (1.15 - i * 0.2)], s: [1, 1, 0.45] });
      }
      b.add(S.box(0.05, 0.016, 0.02), '#d9ac4a', { p: [0, 0.07, Z + 0.064] }, 'metal');
      b.add(S.cone(0.052, 0.11, 4), '#e2a52c', { p: [0, -0.04, Z + 0.09], r: [HALF + 0.9, 0, 0] }, 'metal');
      b.add(S.cone(0.028, 0.06, 4), '#c48a1e', { p: [0, -0.1, Z + 0.09], r: [Math.PI, 0, 0] }, 'metal');
      for (let i = 0; i < 5; i++) b.add(S.cone(0.038, 0.075, 4), i % 2 ? feather : cream,
        { p: [-0.14 + i * 0.07, -0.098, Z + 0.02], r: [Math.PI, 0, 0], s: [1, 1, 0.3] });
      eyeAt(0.108, 0.055, Z + 0.058, 0.068, 0.068, true);
      mouthY = -0.165;
      brow = 0.165; browColor = '#4a2f18';
    } else {
      // Crow: an ivory plague doctor in a purple-black hood and a tilted felt hat.
      const hood = '#3a3552', sheen = '#5c5688', ivory = '#e6d8b4';
      b.add(S.box(0.45, 0.26, 0.05), ivory, { p: [0, 0.055, Z - 0.008] }, 'lacquer');
      for (const s of [-1, 1]) b.add(S.box(0.012, 0.16, 0.008), '#94682e', { p: [s * 0.195, 0.05, Z + 0.02], r: [0, 0, s * 0.25] }, 'metal');
      b.add(S.box(0.5, 0.11, 0.5), hood, { p: [0, 0.235, -0.02] });
      b.add(S.box(0.5, 0.44, 0.08), hood, { p: [0, 0.03, -0.235] });
      for (const s of [-1, 1]) {
        b.add(S.box(0.05, 0.4, 0.46), hood, { p: [s * 0.245, 0.03, -0.02] });
        b.add(S.box(0.058, 0.4, 0.035), sheen, { p: [s * 0.245, 0.03, 0.22] });
      }
      for (let row = 0; row < 2; row++) for (let i = 0; i < 7; i++) {               // layered collar
        const u = (i - 3) / 3;
        b.add(S.cone(0.05 - row * 0.006, 0.17 - row * 0.025, 4), (i + row) % 2 ? sheen : hood,
          { p: [u * 0.25 + row * 0.018, -0.215 - row * 0.055 + u * u * 0.04, 0.15 - u * u * 0.08 - row * 0.025],
            r: [Math.PI - 0.35, 0, u * 0.5], s: [1, 1, 0.45] });
      }
      // The long hooked beak, ivory fading to burnished bronze.
      const path = [[0.035, Z + 0.02], [0.015, Z + 0.115], [-0.02, Z + 0.195], [-0.065, Z + 0.25], [-0.115, Z + 0.278], [-0.17, Z + 0.27]];
      const radii = [0.082, 0.068, 0.053, 0.038, 0.022, 0.002], tones = ['#f1e2b8', '#e8d19c', '#d9b878', '#bd9450', '#94682e'];
      const up = new THREE.Vector3(0, 1, 0);
      for (let i = 0; i < 5; i++) {
        const [y0, z0] = path[i], [y1, z1] = path[i + 1], along = new THREE.Vector3(0, y1 - y0, z1 - z0), len = along.length();
        b.add(S.cyl(radii[i + 1], radii[i], len * 1.12, 7), tones[i],
          { p: [0, (y0 + y1) / 2, (z0 + z1) / 2], q: new THREE.Quaternion().setFromUnitVectors(up, along.normalize()), s: [0.82, 1, 1] }, 'lacquer');
      }
      b.add(S.torus(0.066, 0.01, 18), '#c9a24e', { p: [0, 0.012, Z + 0.12], r: [0.25, 0, 0], s: [0.86, 1, 1] }, 'metal');
      for (const s of [-1, 1]) {
        b.add(S.torus(0.064, 0.016, 24), '#c9a24e', { p: [s * 0.112, 0.082, Z + 0.052] }, 'metal');
        for (let i = 0; i < 4; i++) b.add(S.ball(0.008, 6, 4), '#f0d27a',
          { p: [s * 0.112 + Math.cos(i * HALF + 0.8) * 0.075, 0.082 + Math.sin(i * HALF + 0.8) * 0.075, Z + 0.055] }, 'metal');
      }
      const tip = [0.1, 0, -0.09];
      b.add(S.cyl(0.33, 0.33, 0.022, 20), '#2c2438', { p: [0, 0.285, 0], r: tip });
      b.add(S.cyl(0.175, 0.215, 0.15, 14), '#3a2f4a', { p: [0.012, 0.365, -0.008], r: tip });
      b.add(S.cyl(0.212, 0.22, 0.036, 14), '#b08a3e', { p: [0.004, 0.315, -0.003], r: tip }, 'metal');
      b.add(S.box(0.06, 0.05, 0.02), '#e0b85a', { p: [0.02, 0.318, 0.212], r: tip }, 'metal');
      for (const [x, y, rz, len, tone] of [[0.21, 0.44, -0.55, 0.27, '#a3202f'], [0.25, 0.41, -0.95, 0.21, '#d8473a'], [0.18, 0.47, -0.25, 0.2, '#6c1530']])
        b.add(S.cone(0.038, len, 4), tone, { p: [x, y, 0.06], r: [-0.2, 0, rz], s: [1, 1, 0.3] });
      eyeAt(0.112, 0.082, Z + 0.045, 0.072, 0.064, true);
      mouthY = -0.163;
      brow = 0.178; browColor = '#0e0d13';
    }
    const group = b.build({ cast: true });
    group.children.forEach(m => { if (m.material !== kit.materials.matte) m.castShadow = false; });
    const eyeMaterial = new THREE.MeshBasicMaterial({ color: kit.col(EYE[mask] || EYE.fox), toneMapped: false });
    const irises = irisParts.build({ material: eyeMaterial }).children[0], pupils = pupilParts.build().children[0];
    irises.position.y = pupils.position.y = eyeY;
    const mouth = buildMouth(kit);
    mouth.position.set(0, mouthY, Z + 0.0015);
    group.add(irises, pupils, mouth);
    const brows = [-1, 1].map(s => {
      const m = kit.baker().add(S.box(0.13, 0.03, 0.035), browColor).build().children[0];
      m.position.set(s * 0.11, brow, Z + 0.075);
      group.add(m);
      return m;
    });
    return { group, brows, browY: brow, eyeMaterial, irises, pupils, eyeY, mouth };
  }

  function create(stage) {
    const { kit, scene, TABLE_Y } = stage;
    const { THREE, shapes: S, tween, lerp } = kit;
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const UP = V(0, 1, 0);
    const dispose = o => {
      o.parent?.remove(o);
      o.traverse(m => m.geometry?.dispose());
    };

    // Stretch a unit-tall limb mesh from a to b.
    const dir = V(0, 0, 0);
    function span(mesh, a, b) {
      dir.subVectors(b, a);
      const length = dir.length() || 0.001;
      mesh.position.addVectors(a, b).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(UP, dir.divideScalar(length));
      mesh.scale.y = length;
    }

    const hand = () => {
      const b = kit.baker();
      b.add(S.box(0.105, 0.07, 0.13), SKIN);
      b.add(S.box(0.04, 0.05, 0.07), SKIN, { p: [0.06, 0.005, -0.01], r: [0, 0.5, 0] });
      return b.build();
    };
    const upperArm = shirt => kit.baker().add(S.box(0.135, 1.08, 0.15), shirt).build().children[0];
    const foreArm = shirt => kit.baker().add(S.box(0.12, 1, 0.13), shirt)
      .add(S.box(0.132, 0.12, 0.142), shade(shirt, 0.55), { p: [0, 0.4, 0] }).build({ cast: true }).children[0];

    // Six brass pips per seat, coloured as that player's chambers are spent.
    const pips = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.019, 0.019, 0.012, 10),
      new THREE.MeshBasicMaterial({ toneMapped: false }), 24);
    pips.frustumCulled = false;
    scene.add(pips);
    const pipDummy = new THREE.Object3D(), pipColor = { full: kit.col('#ffd36a'), spent: kit.col('#3b2c1c'), dead: kit.col('#5a1418') };

    const seats = [1, 2, 3].map(local => {
      const root = new THREE.Group(), upper = new THREE.Group(), neck = new THREE.Group();
      upper.position.set(0, 0.62, 0);
      neck.position.set(0, 0.64, 0);
      upper.add(neck);
      root.add(upper);
      // Chair: seat, legs and a high carved back.
      const c = kit.baker();
      c.add(S.box(0.66, 0.08, 0.56), '#4b2c18', { p: [0, 0.5, -0.04] }, 'wood');
      c.add(S.box(0.56, 0.05, 0.46), '#6a222c', { p: [0, 0.55, -0.02] }, 'wood');
      for (const x of [-0.29, 0.29]) {
        c.add(S.box(0.07, 0.5, 0.07), '#3a2214', { p: [x, 0.25, 0.18] }, 'wood');
        c.add(S.box(0.08, 1.38, 0.08), '#3a2214', { p: [x, 0.69, -0.28] }, 'wood');
        c.add(S.ball(0.05), '#b08a3e', { p: [x, 1.4, -0.28] }, 'metal');
      }
      c.add(S.box(0.56, 0.16, 0.05), '#4b2c18', { p: [0, 1.22, -0.28] }, 'wood');
      for (const x of [-0.14, 0, 0.14]) c.add(S.box(0.07, 0.6, 0.035), '#4b2c18', { p: [x, 0.88, -0.29] }, 'wood');
      root.add(c.build({ receive: true }));
      const footing = stage.contactShadow(0.36);
      footing.position.set(0, (0.022 - TABLE_Y * (1 - SCALE)) / SCALE, -0.04);
      root.add(footing);

      // Table-edge lantern, in front and to one side.
      const lantern = new THREE.Group();
      {
        const b = kit.baker();
        b.add(S.cyl(0.062, 0.072, 0.025, 8), '#a9833a', { p: [0, 0.012, 0] }, 'metal');
        for (let i = 0; i < 4; i++) {
          const a = i * HALF + Math.PI / 4;
          b.add(S.box(0.009, 0.13, 0.009), '#a9833a', { p: [Math.cos(a) * 0.052, 0.085, Math.sin(a) * 0.052] }, 'metal');
        }
        b.add(S.cone(0.075, 0.055, 4), '#a9833a', { p: [0, 0.178, 0], r: [0, Math.PI / 4, 0] }, 'metal');
        b.add(S.torus(0.022, 0.005, 10), '#a9833a', { p: [0, 0.22, 0] }, 'metal');
        lantern.add(b.build());
      }
      const flame = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.085, 0.052), new THREE.MeshBasicMaterial({ toneMapped: false }));
      flame.position.y = 0.075;
      lantern.add(flame);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: stage.soft, color: kit.col('#ffab48'), transparent: true,
        opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      halo.position.y = 0.085;
      halo.scale.setScalar(0.34);
      lantern.add(halo);
      scene.add(root, lantern);

      // Your mug, on its coaster beside the lantern.
      const mug = (() => {
        const b = kit.baker();
        b.add(S.cyl(0.085, 0.085, 0.01, 18), '#8c6a2c', { p: [0, 0.008, 0] }, 'metal');
        b.add(S.cyl(0.052, 0.045, 0.12, 12), '#8f949c', { p: [0, 0.073, 0] }, 'metal');
        b.add(S.cyl(0.045, 0.045, 0.006, 12), '#c97d1e', { p: [0, 0.134, 0] }, 'metal');
        b.add(S.torus(0.034, 0.009, 12), '#8f949c', { p: [0.06, 0.075, 0] }, 'metal');
        return b.build({ cast: true });
      })();
      const coaster = stage.contactShadow(0.075);
      coaster.position.y = 0.003;
      mug.add(coaster);
      scene.add(mug);

      const hands = [hand(), hand()];
      root.add(...hands);
      return {
        local, root, upper, neck, lantern, mug, flame, halo, hands, arms: [], head: null, torso: null, fan: null, info: null,
        mood: 'idle', since: 0, gesture: null, gestureT: 0, cards: 0, chambers: 0, alive: true, flare: 0,
        look: null, lids: 1, yaw: 0, pitch: 0, lean: 0, hunch: 0, tilt: 0, phase: local * 1.9, pos: [V(0, 0, 0), V(0, 0, 0)],
        gaze: { on: false, yaw: 0, pitch: 0 }, hold: null, holdPhase: '', talk: 0, goal: [[0, 0, 0], [0, 0, 0]],
        face: { width: 0, open: 0, curve: 0, skew: 0 },
      };
    });

    let fanTexture = null;
    const fanMaterial = () => fanTexture || (fanTexture = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide,
      emissive: kit.col('#2a0c0c') }));
    function setCards(local, count) {
      const s = seats[local - 1];
      if (!s || (s.cards === count && s.fan)) return;
      s.cards = count;
      if (s.fan) dispose(s.fan);
      const b = kit.baker();
      for (let i = 0; i < count; i++) {
        const a = (i - (count - 1) / 2) * 0.17, x = -Math.sin(a) * 0.2, y = Math.cos(a) * 0.2 - 0.2, z = i * 0.004;
        const at = { p: [x, y + 0.06, z], r: [0, 0, a] };
        b.add(S.box(0.105, 0.16, 0.003), '#e8cf8a', at);
        b.add(S.box(0.089, 0.144, 0.005), '#6d1f2c', at);
        b.add(S.box(0.034, 0.05, 0.007), '#c9a24e', at);
      }
      s.fan = b.build({ material: fanMaterial() });
      s.fan.position.set(0, 0.97, 0.44);
      s.fan.rotation.x = -0.3;
      s.root.add(s.fan);
    }

    function dress(s, info) {
      if (s.torso) dispose(s.torso);
      s.eyeWant = null;
      if (s.head) { s.head.eyeMaterial.dispose(); s.head.mouth.material.dispose(); dispose(s.head.group); }
      s.arms.flatMap(a => [a.upper, a.fore]).forEach(dispose);
      const shirt = hexOr(info.shirt, '#8e4a6b'), dim = shade(shirt, 0.62), light = shade(shirt, 1.3);
      const b = kit.baker();
      b.add(S.box(0.52, 0.6, 0.3), shirt, { p: [0, 0.29, 0] });
      b.add(S.box(0.56, 0.11, 0.33), shirt, { p: [0, 0.55, 0] });
      for (const x of [-1, 1]) b.add(S.box(0.085, 0.36, 0.02), dim, { p: [x * 0.075, 0.4, 0.155], r: [0, 0, -x * 0.34] });
      b.add(S.box(0.09, 0.26, 0.012), '#f3e9d6', { p: [0, 0.47, 0.152] });
      for (const x of [-1, 1]) b.add(S.box(0.11, 0.05, 0.03), light, { p: [x * 0.075, 0.6, 0.155], r: [0, 0, x * 0.42] });
      for (const y of [0.14, 0.23, 0.32]) b.add(S.ball(0.017, 8, 6), '#d9ac4a', { p: [0, y, 0.158] }, 'metal');
      b.add(S.box(0.53, 0.06, 0.31), DARK, { p: [0, 0.02, 0] });
      b.add(S.cyl(0.085, 0.095, 0.1, 10), SKIN, { p: [0, 0.63, 0] });
      b.add(S.box(0.46, 0.2, 0.34), '#33415c', { p: [0, -0.06, 0.05] });
      s.torso = b.build({ cast: true, receive: true });
      s.torso.children.forEach(m => { if (m.material !== kit.materials.matte) m.castShadow = false; });
      s.upper.add(s.torso);
      s.head = buildHead(kit, info.mask);
      s.head.group.position.set(0, 0.22, 0.01);
      s.neck.add(s.head.group);
      s.arms = [-1, 1].map(side => {
        const upper = upperArm(shirt), fore = foreArm(shirt);
        s.root.add(upper, fore);
        return { side, upper, fore };
      });
    }

    let count = 4;
    const present = s => s.local < count && !!s.info;
    function show(s) {
      s.root.visible = s.lantern.visible = s.mug.visible = present(s);
    }
    function setSeat(local, info) {
      const s = seats[local - 1];
      if (!s) return;
      if (!info) {
        if (!s.info) return;
        s.info = null;
        s.gaze.on = false;
        show(s);
        drawPips();
        return;
      }
      const key = `${info.shirt}|${info.mask}`;
      if (s.info && s.info.key === key && s.info.name === info.name && s.info.ai === !!info.ai) return;
      const changed = !s.info || s.info.key !== key;
      if (changed && s.key !== key) dress(s, info);
      s.key = key;
      if (s.info?.name !== info.name) s.gaze.on = false;
      const arrived = !s.info;
      s.info = { key, mask: info.mask, name: info.name, ai: !!info.ai };
      setCards(local, s.cards);
      if (arrived) { show(s); drawPips(); }
    }
    // Put `grip` (a live world vector) in a hand, or null to let go. `phase` picks the face to pull.
    function holdGun(local, grip, phase = '') {
      if (!local) { me.hold = grip; placeOwn(); return; }
      const s = seats[local - 1];
      if (s) { s.hold = grip; s.holdPhase = phase; }
    }
    function seatPoint(local, x, y, z, out) {
      const s = seats[local - 1];
      s.root.updateWorldMatrix(true, false);
      return s.root.localToWorld(out.set(x, y, z));
    }
    // Where a remote friend is looking; null hands the head back to the acting.
    function setGaze(local, yaw, pitch) {
      const s = seats[local - 1];
      if (!s) return;
      s.gaze.on = yaw !== null;
      if (s.gaze.on) { s.gaze.yaw = yaw; s.gaze.pitch = pitch; }
    }
    function talk(local, seconds = 1.6) {
      const s = seats[local - 1];
      if (s && s.mood !== 'eliminated') s.talk = seconds;
    }
    function setLayout(n) {
      if (n === count) return;
      count = n;
      stage.setLayout(n);
      for (const s of seats) { s.gaze.on = false; s.look = null; }
      layout();
    }

    function setMood(local, mood) {
      const s = seats[local - 1];
      if (!s || s.mood === mood || (s.mood === 'eliminated' && mood !== 'reset')) return;
      s.mood = mood === 'reset' ? 'idle' : mood;
      s.since = 0;
      if (mood === 'relieved') s.flare = 1;
      if (mood === 'eliminated') {
        const p = V(0, 0, 0);
        s.lantern.getWorldPosition(p);
        stage.puff(p.add(V(0, 0.2, 0)));
      }
    }
    function gesture(local, name) {
      const s = seats[local - 1];
      if (!s || s.mood === 'eliminated') return;
      s.gesture = name;
      s.gestureT = 0;
    }
    const EMOTE_GESTURE = { truth: 'tap', eyes: 'point', blink: 'stare', gamble: 'slam', lol: 'laugh' };

    // ---- your own seat: sleeves and hands at the bottom corners
    const me = { group: new THREE.Group(), parts: null, shirt: '', tap: 0, sway: 0, hold: null };
    const spare = () => ({ position: V(0, 0, 0), quaternion: new THREE.Quaternion() });
    const wristAt = spare(), elbowAt = spare();
    scene.add(me.group);
    function setOwn(shirt) {
      shirt = hexOr(shirt, '#e52521');
      if (me.shirt === shirt && me.parts) return;
      me.shirt = shirt;
      for (const part of me.parts?.flatMap(p => [p.fore, p.hand]) || []) dispose(part);
      me.parts = [-1, 1].map(side => {
        const fore = foreArm(shirt), h = hand();
        fore.castShadow = false;
        me.group.add(fore, h);
        return { side, fore, hand: h };
      });
      placeOwn();
    }
    function placeOwn() {
      if (!me.parts) return;
      const portrait = stage.view.portrait, bob = me.tap + me.sway;
      for (let i = 0; i < me.parts.length; i++) {
        const side = me.parts[i].side, fore = me.parts[i].fore, h = me.parts[i].hand;
        const holding = !!me.hold && side === 1;
        const wrist = stage.anchor(side * (portrait ? 0.64 : 0.29), (portrait ? -0.69 : -0.99) + bob, 1.02, wristAt);
        const elbow = holding
          ? stage.anchor(portrait ? 0.92 : 0.76, portrait ? -0.78 : -0.92, 0.74, elbowAt).position
          : stage.anchor(side * (portrait ? 1.3 : 0.58), (portrait ? -1.05 : -1.6), 0.92, elbowAt).position;
        if (holding) wrist.position.copy(me.hold);                               // the gun is in this hand
        span(fore, elbow, wrist.position);
        fore.scale.x = fore.scale.z = portrait ? 0.62 : 1;
        h.scale.setScalar(portrait ? 0.7 : 1);
        h.position.copy(wrist.position);
        h.quaternion.copy(wrist.quaternion);
        h.rotateY(side * 0.45);
        h.rotateX(0.5);
      }
    }

    // ---- the mirror shows a little likeness of you in your mask
    let mirrorMask = '';
    const likenesses = new Map(Object.keys(EYE).map(mask => {
      const head = buildHead(kit, mask).group;
      const [x, y, z] = stage.table.mirror, a = stage.table.face;
      head.position.set(x + Math.sin(a) * 0.015, y - 0.015, z + Math.cos(a) * 0.015);
      head.scale.set(0.27, 0.27, 0.13);
      head.rotation.y = a;
      head.visible = false;
      scene.add(head);
      return [mask, head];
    }));
    let spinJob = null;
    function setMirror(mask) {
      if (mask === mirrorMask || !likenesses.has(mask)) return;
      mirrorMask = mask;
      for (const [key, head] of likenesses) head.visible = key === mask;
      const head = likenesses.get(mask), a = stage.table.face;
      if (spinJob) kit.cancel(spinJob);
      spinJob = tween(0.45, k => { head.rotation.y = a + (1 - k) * Math.PI * 2; }, { ease: kit.easeOut });
    }

    const seatPosition = local => stage.seatPosition(local, count);
    function layout() {
      for (const s of seats) {
        const p = seatPosition(s.local);
        s.root.position.copy(p);
        s.root.position.y = TABLE_Y * (1 - SCALE);               // shrink about the table top
        s.root.scale.setScalar(SCALE);
        s.root.rotation.y = Math.atan2(-p.x, -p.z);
        const inward = V(-p.x, 0, -p.z).normalize(), side = V(inward.z, 0, -inward.x);
        s.lantern.position.copy(p).addScaledVector(inward, p.length() - 0.9).addScaledVector(side, 0.34);
        s.lantern.position.y = TABLE_Y;
        s.mug.position.copy(p).addScaledVector(inward, p.length() - 0.86).addScaledVector(side, -0.36);
        s.mug.position.y = TABLE_Y;
        s.mug.rotation.y = s.root.rotation.y;
        show(s);
      }
      placeOwn();
      drawPips();
    }
    function drawPips() {
      for (let local = 0; local < 4; local++) {
        const p = seatPosition(local), inward = V(-p.x, 0, -p.z).normalize(), side = V(inward.z, 0, -inward.x);
        const s = local ? seats[local - 1] : null, spent = local ? s.chambers : me.chambers || 0;
        const dead = local ? !s.alive : me.dead;
        const empty = local >= count || (!!local && !s.info);
        for (let i = 0; i < 6; i++) {
          const at = V(0, 0, 0).addScaledVector(inward, -(local ? 0.9 : 0.94)).addScaledVector(side, (i - 2.5) * 0.052);
          pipDummy.position.set(at.x, TABLE_Y + 0.008, at.z);
          pipDummy.scale.setScalar(empty ? 0 : 1);
          pipDummy.updateMatrix();
          pips.setMatrixAt(local * 6 + i, pipDummy.matrix);
          pips.setColorAt(local * 6 + i, dead ? pipColor.dead : i < spent ? pipColor.spent : pipColor.full);
        }
      }
      pips.instanceMatrix.needsUpdate = true;
      pips.instanceColor.needsUpdate = true;
    }
    function setStatus(local, chambers, alive) {
      if (local === 0) {
        if (me.chambers === chambers && me.dead === !alive) return;
        me.chambers = chambers;
        me.dead = !alive;
      } else {
        const s = seats[local - 1];
        if (s.chambers === chambers && s.alive === alive) return;
        s.chambers = chambers;
        if (alive && !s.alive) setMood(local, 'reset');
        s.alive = alive;
      }
      drawPips();
    }

    const target = V(0, 0, 0), shoulder = V(0, 0, 0), elbow = V(0, 0, 0);
    const flashColour = kit.col('#fff6cf'), LIP_KEYS = ['width', 'open', 'curve', 'skew'];
    const put = (hand, x, y, z) => { hand[0] = x; hand[1] = y; hand[2] = z; };
    let time = 0;
    function update(dt) {
      time += dt;
      const still = stage.isStill(), ease = Math.min(1, dt * 7);
      me.sway = still ? 0 : Math.sin(time * 1.5) * 0.006;
      placeOwn();
      for (const s of seats) {
        if (!s.head || !s.root.visible) continue;
        s.since += dt;
        s.gestureT += dt;
        const t = still ? 0 : time + s.phase, mood = s.mood, dead = mood === 'eliminated';
        const breathe = dead || still ? 0 : Math.sin(t * Math.PI / 2) * 0.012;
        let lean = 0, hunch = 0, tilt = 0, brow = 0, browLift = 0, yaw = still ? 0 : Math.sin(t * 0.43) * 0.1 + Math.sin(t * 0.17) * 0.12, pitch = 0.05;
        const hands = s.goal, face = s.face;
        put(hands[0], -0.155, 0.85, 0.44);
        put(hands[1], 0.155, 0.85, 0.44);
        face.width = 0.14; face.open = 0.004; face.curve = 0.012; face.skew = 0;
        let lids = 1, gazeX = still ? 0 : Math.sin(t * 0.61) * 0.007, gazeY = 0;
        if (!still && (t * 0.29 + s.local * 0.31) % 1 < 0.035) lids = 0.1;
        if (s.look && !dead) {
          target.copy(s.look);
          s.root.worldToLocal(target);
          yaw = Math.max(-0.95, Math.min(0.95, Math.atan2(target.x, target.z)));
          pitch = Math.max(-0.2, Math.min(0.35, -Math.atan2(target.y - 1.46, Math.hypot(target.x, target.z))));
        }
        if (mood === 'turn') {
          lean = 0.04;
          if (!still) {                                                   // fidgeting with the cards
            hands[1][1] += Math.max(0, Math.sin(t * 6)) * 0.022;
            hands[0][0] += Math.sin(t * 2.3) * 0.018;
            gazeX = Math.sin(t * 1.7) * 0.016; gazeY = -0.004;
          }
          browLift = 0.012; face.skew = 0.008; face.curve = 0.018;
        } else if (mood === 'suspicious') {
          lean = 0.21; brow = 0.42; browLift = -0.014;
          lids = Math.min(lids, 0.5); face.curve = -0.024; face.width = 0.12; gazeX = 0;
          if (!still) yaw += Math.sin(t * 1.9) * 0.1;
        } else if (mood === 'accused') {
          hunch = 0.05; lean = 0.05; brow = -0.34; browLift = 0.014;
          lids = 1.3; face.width = 0.065; face.open = still ? 0.03 : 0.03 + Math.sin(t * 19) * 0.007; face.curve = -0.006;
          if (!still) { gazeX = Math.sin(t * 11) * 0.017; gazeY = Math.sin(t * 7) * 0.006; }
          if (!still) { yaw = Math.sin(t * 7.3) * 0.55; lean += Math.sin(t * 31) * 0.008; hands[0][0] += Math.sin(t * 29) * 0.006; hands[1][0] -= Math.sin(t * 33) * 0.006; }
        } else if (mood === 'relieved') {
          const k = Math.min(1, s.since / 0.6);
          lean = -0.1 * Math.sin(Math.PI * Math.min(1, s.since / 2.2)); pitch = -0.34 * Math.sin(Math.PI * Math.min(1, s.since / 1.8));
          brow = -0.12; browLift = 0.02 * k;
          hunch = 0.035 * k; lids = 0.14; face.curve = 0.036; face.open = 0.014;
          if (s.since > 2.4) s.mood = 'idle';
        } else if (dead) {
          const k = kit.easeOut(Math.min(1, s.since / 0.55));
          lids = 0.1; face.open = 0.03; face.curve = -0.02; face.width = 0.1; gazeX = 0;
          lean = -0.42 * k - Math.sin(Math.PI * k) * 0.12; tilt = 0.31 * k; pitch = 0.3 * k; yaw = 0.25 * k;
          for (let i = 0; i < 2; i++) put(hands[i], lerp(i ? 0.155 : -0.155, i ? 0.4 : -0.4, k), lerp(0.85, 0.6, k), lerp(0.44, 0.1, k));
        }

        // A friend's real gaze wins over the idle acting, but not over the big beats.
        if (s.gaze.on && (mood === 'idle' || mood === 'turn' || mood === 'suspicious')) {
          const w = mood === 'suspicious' ? 0.8 : 1;
          yaw = lerp(yaw, Math.max(-1.31, Math.min(1.31, s.gaze.yaw)), w);
          pitch = lerp(pitch, 0.05 + s.gaze.pitch * 0.8, w);
          gazeX = Math.max(-0.014, Math.min(0.014, s.gaze.yaw * 0.012));
        }

        // Gestures ride on top of whatever the mood is.
        const g = s.gesture, gt = s.gestureT;
        if (g && !dead) {
          const arc = d => Math.sin(Math.PI * Math.min(1, gt / d));
          if (g === 'play') {                                             // a sly reach and a card slap
            const k = arc(0.7); put(hands[1], lerp(0.155, 0.04, k), 0.85 + k * 0.22, 0.44 + k * 0.3); tilt += 0.08 * k; lean += 0.1 * k;
            if (gt < 1.3) { face.skew = 0.02; face.curve = 0.026; lids = Math.min(lids, 0.6); }
          }
          else if (g === 'wave') { const k = arc(1.6); put(hands[1], lerp(0.155, 0.45 + Math.sin(gt * 13) * 0.08, k), 0.85 + k * 0.62, 0.44 - k * 0.22); tilt += Math.sin(gt * 16) * 0.09 * k; pitch -= 0.14 * k; face.curve = 0.028; }
          else if (g === 'tap') { const k = arc(1.4); hands[1][1] += Math.abs(Math.sin(gt * 11)) * 0.09 * k; tilt -= 0.1 * k; browLift += 0.02 * k; face.curve = 0.034; face.open = 0.012 * k; }
          else if (g === 'point') { const k = arc(1.5); put(hands[1], lerp(0.155, 0.1, k), 0.85 + k * 0.38, 0.44 + k * 0.28); brow += 0.3 * k; face.skew = 0.014; lids = Math.min(lids, 0.6); }
          else if (g === 'stare') { const k = arc(1.8); lean += 0.18 * k; brow += 0.35 * k; lids = 1.25; gazeX = 0; }
          else if (g === 'cheer') {                                       // both fists up, bouncing
            const k = arc(1.7), hop = still ? 0 : Math.abs(Math.sin(gt * 9)) * k;
            for (let i = 0; i < 2; i++) put(hands[i], lerp(i ? 0.155 : -0.155, i ? 0.42 : -0.42, k), 0.85 + k * 0.6 + hop * 0.12, 0.44 - k * 0.2);
            hunch -= 0.045 * hop; pitch -= 0.18 * k; face.curve = 0.042; face.open = 0.055 * k; lids = 1 - 0.45 * k;
          }
          else if (g === 'laugh') {
            const k = arc(1.8), shake = still ? 0 : Math.sin(gt * 17) * k;
            pitch -= 0.28 * k; hunch += shake * 0.018; tilt += shake * 0.05; lean -= 0.07 * k;
            face.curve = 0.044; face.width = 0.16; face.open = (0.045 + Math.abs(shake) * 0.025) * k; lids = 1 - 0.8 * k;
          }
          else if (g === 'slam') {                                        // wind up, strike, hold
            const up = gt < 0.3 ? Math.sin(gt / 0.3 * HALF) : Math.max(0, 1 - (gt - 0.3) / 0.1);
            const hit = gt < 0.3 ? 0 : Math.max(0, Math.min(1, (gt - 0.3) / 0.1, 1 - (gt - 0.9) / 0.4));
            put(hands[1], 0.155 + 0.14 * up, 0.85 + up * 0.55, 0.44 - 0.1 * up + hit * 0.14);
            lean += 0.14 * hit; brow += 0.3 * Math.max(up, hit); face.open = 0.045 * hit; face.curve = -0.022;
          }
          if (gt > 1.9) s.gesture = null;
        }
        if (s.talk > 0 && !dead) {
          s.talk -= dt;
          face.width = 0.11;
          face.open = 0.01 + (still ? 0.012 : Math.abs(Math.sin(time * 15 + s.phase)) * 0.04);
        }

        // Holding the revolver: the gun hand follows it, and the face says what they mean by it.
        if (s.hold) {
          target.copy(s.hold);
          s.root.worldToLocal(target);
          put(hands[1], target.x, target.y, target.z);
          if (!dead && s.holdPhase === 'self') {
            yaw = -0.18 + (still ? 0 : Math.sin(t * 9.5) * 0.06);         // tense flinch slightly away from barrel
            tilt = -0.09;
            pitch = 0.04;
            brow = -0.38;
            lids = 1.28;
            face.open = 0.022;
            face.curve = -0.018;
          }
        }

        const rate = mood === 'accused' ? Math.min(1, dt * 14) : ease;
        const turn = s.gaze.on ? Math.min(1, dt * 12) : (s.since > (s.local - 1) * 0.08 ? Math.min(1, dt * 8) : 0);
        s.lean += (lean - s.lean) * ease;
        s.hunch += (hunch - s.hunch) * ease;
        s.tilt += (tilt - s.tilt) * ease;
        s.yaw += (yaw - s.yaw) * (mood === 'accused' ? rate : turn);
        s.pitch += (pitch - s.pitch) * turn;
        const lips = s.head.mouth.userData.shape;
        for (let i = 0; i < LIP_KEYS.length; i++) lips[LIP_KEYS[i]] += (face[LIP_KEYS[i]] - lips[LIP_KEYS[i]]) * ease;
        shapeMouth(s.head.mouth);
        s.lids += (lids - s.lids) * Math.min(1, dt * 22);
        s.head.irises.scale.y = s.head.pupils.scale.y = s.lids;
        s.head.pupils.visible = s.lids > 0.25;
        s.head.pupils.position.set(gazeX, s.head.eyeY + gazeY, 0);
        s.head.group.rotation.z += ((dead ? 0.2 : 0) - s.head.group.rotation.z) * ease;      // mask knocked askew
        s.halo.material.opacity = dead ? 0 : (mood === 'turn' ? 0.62 : 0.38) * (still ? 1 : 0.9 + Math.sin(t * 9) * 0.1);
        s.halo.scale.setScalar(0.34 * (1 + s.flare * 0.9));
        s.upper.rotation.x = s.lean;
        s.upper.position.y = 0.62 + breathe - s.hunch * 0.3;
        s.neck.position.y = 0.64 - s.hunch;
        s.neck.rotation.set(s.pitch - s.lean * 0.7, s.yaw, s.tilt, 'YXZ');
        s.head.brows.forEach((m, i) => {
          const side = i ? 1 : -1;
          m.rotation.z += (side * brow - m.rotation.z) * ease;
          m.position.y = s.head.browY + browLift;
        });
        const eye = s.head.eyeMaterial.color;
        const want = dead ? '#1b1512' : mood === 'suspicious' ? '#ffab1f' : mood === 'accused' ? '#ffffff' : EYE[s.info.mask] || EYE.fox;
        if (s.eyeWant !== want || s.eyeFor !== s.info.key) { s.eyeWant = want; s.eyeFor = s.info.key; s.eyeTarget = kit.col(want); }
        eye.lerp(s.eyeTarget, ease);

        s.upper.updateMatrix();
        for (let i = 0; i < s.arms.length; i++) {
          const a = s.arms[i];
          shoulder.set(a.side * 0.33, 0.52, 0).applyMatrix4(s.upper.matrix);
          s.pos[i].lerp(target.set(...hands[i]), s.pos[i].lengthSq() ? Math.min(1, dt * (s.gesture === 'slam' ? 30 : 14)) : 1);
          elbow.addVectors(shoulder, s.pos[i]).multiplyScalar(0.5);
          elbow.x += a.side * 0.11;
          elbow.y -= 0.07;
          elbow.z -= 0.03;
          elbow.y = Math.max(elbow.y, dead ? 0.62 : 0.86);
          if (s.hold && i === 1) s.pos[i].lerp(target, Math.min(1, dt * 30));
          span(a.upper, shoulder, elbow);
          span(a.fore, elbow, s.pos[i]);
          s.hands[i].position.copy(s.pos[i]);
          s.hands[i].rotation.y = -a.side * 0.35;
        }
        if (s.fan) {
          s.fan.visible = s.cards > 0 && !dead;
          s.fan.position.y = 0.97 + breathe;
        }
        s.flare = Math.max(0, s.flare - dt * 0.55);
        const glow = dead ? '#1a120c' : mood === 'turn' ? '#ffdf8a' : '#d98a30';
        if (s.glowKey !== glow) { s.glowKey = glow; s.glowTarget = kit.col(glow); }
        s.flame.material.color.lerp(s.glowTarget, ease);
        s.flame.scale.setScalar(1 + s.flare * 0.5 + (mood === 'turn' && !still ? Math.sin(t * 5) * 0.12 : 0));
        if (s.flare > 0) s.flame.material.color.lerp(flashColour, s.flare);
      }
    }

    stage.onLayout(layout);
    return {
      holdGun, seatPoint,
      setSeat, setMood, gesture, setCards, setStatus, setOwn, setMirror, update, seatPosition, setLayout, setGaze, talk,
      emote(local, id) { gesture(local, EMOTE_GESTURE[id] || 'wave'); },
      // Everyone (but the target) turns toward a seat; null lets their eyes wander.
      lookAt(local) {
        const at = local === null || local === undefined ? null : seatPosition(local).clone().setY(local ? 1.4 : 1.55);
        for (const s of seats) { s.look = s.local === local ? null : at; s.since = s.mood === 'eliminated' ? s.since : 0; }
      },
      headPosition(local, out) {
        const s = seats[local - 1];
        s.neck.updateWorldMatrix(true, false);
        return s.neck.localToWorld(out.set(0, s.info?.mask === 'crow' ? 0.93 : 0.82, 0));
      },
      handPosition(local) {
        if (!local) return stage.anchor(0, -0.6, 1.0).position;
        const s = seats[local - 1];
        s.root.updateWorldMatrix(true, false);
        return s.root.localToWorld(V(0.05, 1.0, 0.52));
      },
      // A sleeve rises and raps the table; a bigger strength is a slam.
      tapOwn(strength = 0.08) { tween(0.38, (_, k) => { me.tap = Math.sin(k * Math.PI * 2) * strength * (k < 0.5 ? 1 : 0.5); placeOwn(); }); },
      reset() { me.hold = null; for (const s of seats) { s.hold = null; s.mood = 'idle'; s.gesture = null; s.since = 9; s.flare = 0; s.look = null; } },
    };
  }

  globalThis.TavernCharacters = Object.freeze({ create });
})();
