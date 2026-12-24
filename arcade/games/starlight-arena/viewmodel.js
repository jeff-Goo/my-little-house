/* Sculpted first-person weapons: bevelled side profiles, bright worn edges, gloved hands, spring motion.
   Gun space: u = forward (world -z), v = up, x = right; the trigger hand's grip is the origin. */
(() => {
  'use strict';
  const Art = globalThis.ArenaArt, { WEAPONS } = globalThis.ArenaTune;
  const STEEL = '#565b63', DARK = '#33363d', BLACK = '#202227', WOOD = '#9a4f2c', SAND = '#b4532f', GOLD = '#d7a84a',
    SILVER = '#b9bec6', TEAL = '#2f7f86', IVORY = '#e9dfc6', OLIVE = '#4f6a5a';
  // [node, kind, data...]: 'p' profile points, width, colour, x, bevel. 'c' radius, u0, u1, v, colour, x.
  const P = (node, points, width, color, x = 0, bevel = .004) => ({ node, points, width, color, x, bevel });
  const C = (node, r, u0, u1, v, color, x = 0, seg = 14) => ({ node, r, u0, u1, v, color, x, seg });
  const quad = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  const guard = () => P('body', [[.012, .002], [.078, .002], [.070, -.040], [.018, -.042], [.018, -.034], [.062, -.031], [.067, -.006], [.012, -.006]], .012, BLACK, 0, .0015);
  const trigger = () => P('trigger', [[.028, .002], [.040, .002], [.035, -.016], [.038, -.029], [.028, -.024]], .008, SILVER, 0, .0012);

  const MODELS = {
    ak: { muzzle: [0, .046, .65], eject: [.035, .07, .12], left: [-.01, -.012, .27], parts: [
      P('body', [[-.06, 0], [.20, 0], [.20, .062], [-.04, .062], [-.06, .046]], .046, STEEL),
      P('body', [[-.05, .062], [.17, .062], [.165, .080], [.13, .089], [-.02, .089], [-.05, .074]], .038, DARK, 0, .006),
      P('body', [[-.06, .056], [-.06, .012], [-.12, -.002], [-.31, -.058], [-.325, .028], [-.10, .060]], .034, WOOD, 0, .007),
      P('body', [[-.335, -.062], [-.310, -.058], [-.322, .032], [-.346, .032]], .040, DARK),
      P('body', [[-.038, .002], [.014, .002], [-.010, -.097], [-.062, -.089]], .030, WOOD, 0, .007),
      P('mag', [[.074, .004], [.142, .004], [.156, -.066], [.198, -.152], [.138, -.178], [.100, -.094]], .032, SAND, 0, .005),
      P('mag', [[.090, -.034], [.146, -.040], [.152, -.052], [.096, -.046]], .040, GOLD, 0, .002),
      P('mag', [[.112, -.092], [.166, -.102], [.174, -.114], [.118, -.104]], .040, GOLD, 0, .002),
      guard(), trigger(),
      P('body', [[.20, .004], [.345, .012], [.345, .050], [.20, .054]], .048, WOOD, 0, .008),
      P('body', [[.205, .058], [.335, .058], [.328, .083], [.212, .086]], .032, WOOD, 0, .008),
      C('body', .0095, .34, .58, .046, DARK), C('body', .0115, .33, .455, .073, STEEL),
      P('body', [[.428, .034], [.470, .034], [.462, .084], [.438, .084]], .024, DARK),
      P('body', [[.528, .050], [.562, .050], [.550, .114], [.538, .114]], .010, BLACK, 0, .002),
      C('body', .0150, .575, .640, .046, BLACK, 0, 10),
      P('body', [[.148, .086], [.192, .083], [.192, .097], [.156, .104]], .020, BLACK, 0, .002),
      P('slide', quad(.100, .062, .136, .075), .026, SILVER, .032, .003),
      P('body', [[-.030, .020], [.072, .030], [.072, .038], [-.030, .030]], .005, SILVER, .027, .001),
    ] },
    m4: { muzzle: [0, .048, .72], eject: [.032, .06, .08], left: [-.01, -.008, .27], parts: [
      P('body', [[-.07, .028], [.19, .028], [.19, .072], [.15, .082], [-.05, .082], [-.07, .064]], .042, DARK),
      P('body', [[-.065, 0], [.085, 0], [.085, -.022], [.155, -.022], [.170, .030], [-.065, .030]], .038, STEEL),
      P('mag', [[.090, -.018], [.150, -.018], [.166, -.150], [.180, -.168], [.116, -.176], [.104, -.150]], .030, BLACK),
      P('mag', quad(.108, -.160, .186, -.180), .036, TEAL, 0, .003),
      C('body', .016, -.22, -.07, .050, DARK), P('body', [[-.34, -.040], [-.20, -.006], [-.13, .030], [-.13, .066], [-.33, .068]], .036, BLACK, 0, .007),
      P('body', quad(-.36, -.044, -.334, .072), .042, DARK),
      P('body', [[-.040, .002], [.012, .002], [-.016, -.092], [-.064, -.082]], .028, BLACK, 0, .007),
      guard(), trigger(),
      P('body', [[.19, .018], [.40, .024], [.41, .040], [.41, .062], [.40, .078], [.19, .078]], .046, IVORY, 0, .010),
      P('body', quad(-.04, .082, .40, .094), .020, BLACK, 0, .002),
      P('body', quad(.20, .030, .39, .044), .052, TEAL, 0, .002),
      C('body', .0090, .40, .46, .048, STEEL), C('body', .0185, .455, .70, .048, BLACK, 0, 16), C('body', .0200, .46, .478, .048, TEAL, 0, 16),
      P('body', [[.355, .094], [.390, .094], [.380, .128], [.366, .128]], .012, BLACK, 0, .002),
      P('body', [[-.03, .094], [.02, .094], [.014, .120], [-.02, .120]], .022, BLACK, 0, .002),
      P('slide', quad(-.076, .066, -.040, .080), .052, SILVER, 0, .002),
    ] },
    awp: { muzzle: [0, .05, .84], eject: [.035, .07, .06], left: [-.01, -.020, .25], parts: [
      P('body', [[-.34, -.075], [-.19, -.062], [-.10, -.006], [-.045, -.004], [.34, .008], [.34, .040], [.20, .052], [-.12, .052], [-.18, .040], [-.34, .048]], .046, OLIVE, 0, .010),
      P('body', [[-.355, -.080], [-.332, -.076], [-.332, .052], [-.358, .052]], .050, BLACK),
      P('body', [[-.27, .050], [-.14, .052], [-.15, .074], [-.26, .072]], .040, IVORY, 0, .008),
      P('body', [[-.045, -.002], [.004, -.002], [-.022, -.095], [-.072, -.084]], .032, BLACK, 0, .008),
      P('body', quad(-.08, .050, .19, .080), .038, STEEL),
      P('mag', [[.080, .006], [.150, .006], [.146, -.052], [.086, -.052]], .032, DARK),
      guard(), trigger(),
      C('body', .0125, .19, .76, .058, STEEL), C('body', .0200, .75, .84, .058, BLACK, 0, 10),
      P('body', quad(.10, .010, .33, .026), .054, GOLD, 0, .002),
      C('scope', .0210, -.06, .20, .132, BLACK, 0, 16), C('scope', .0310, .19, .27, .132, BLACK, 0, 18), C('scope', .0270, -.11, -.05, .132, BLACK, 0, 18),
      C('scope', .0250, .268, .274, .132, '#6fd6ff', 0, 18), C('scope', .0110, .06, .092, .164, DARK), C('scope', .0110, .06, .092, .132, DARK, .030),
      P('scope', quad(-.01, .078, .02, .116), .022, STEEL), P('scope', quad(.14, .078, .17, .116), .022, STEEL),
      P('slide', quad(.000, .058, .034, .074), .044, SILVER, .036, .003), C('slide', .0140, .004, .030, .044, SILVER, .062, 10),
    ] },
    deagle: { muzzle: [0, .058, .27], eject: [.03, .07, .05], left: [-.028, -.075, -.01], parts: [
      P('slide', [[-.060, .036], [.232, .036], [.232, .060], [.216, .086], [-.040, .086], [-.062, .062]], .038, SILVER, 0, .004),
      P('slide', quad(.02, .086, .21, .092), .014, GOLD, 0, .0015),
      P('slide', quad(-.040, .044, -.032, .078), .044, DARK, 0, .001), P('slide', quad(-.022, .044, -.014, .078), .044, DARK, 0, .001),
      P('slide', quad(-.004, .044, .004, .078), .044, DARK, 0, .001),
      P('slide', [[.196, .086], [.214, .086], [.208, .104], [.200, .104]], .010, BLACK, 0, .0015),
      P('slide', quad(-.046, .086, -.022, .100), .026, BLACK, 0, .0015),
      C('slide', .0090, .230, .238, .060, BLACK),
      P('body', [[-.055, .006], [.185, .012], [.185, .038], [-.060, .038]], .034, STEEL),
      P('body', [[-.052, .010], [.014, .010], [-.020, -.112], [-.080, -.102]], .034, STEEL, 0, .008),
      P('body', [[-.042, -.004], [.000, -.004], [-.028, -.096], [-.066, -.090]], .042, WOOD, 0, .004),
      C('body', .0075, -.040, -.030, -.050, GOLD, .023, 10),
      guard(), trigger(),
      P('body', [[-.062, .040], [-.050, .072], [-.072, .086], [-.078, .070]], .012, GOLD, 0, .002),
      P('mag', [[-.080, -.102], [-.016, -.112], [-.020, -.128], [-.086, -.118]], .036, GOLD, 0, .003),
    ] },
    usp: { muzzle: [0, .052, .37], eject: [.028, .064, .05], left: [-.028, -.072, -.01], parts: [
      P('slide', [[-.055, .032], [.168, .032], [.168, .068], [.150, .076], [-.045, .076], [-.058, .056]], .032, DARK, 0, .005),
      P('slide', quad(-.040, .040, -.033, .070), .037, BLACK, 0, .001), P('slide', quad(-.025, .040, -.018, .070), .037, BLACK, 0, .001),
      P('slide', quad(-.010, .040, -.003, .070), .037, BLACK, 0, .001),
      P('slide', quad(.140, .076, .156, .090), .008, IVORY, 0, .0012), P('slide', quad(-.046, .076, -.026, .090), .022, BLACK, 0, .0012),
      P('body', [[-.050, .006], [.150, .010], [.150, .034], [-.052, .034]], .030, TEAL),
      P('body', [[-.048, .008], [.012, .008], [-.018, -.104], [-.072, -.096]], .030, BLACK, 0, .007),
      P('body', [[-.038, -.006], [-.002, -.006], [-.026, -.088], [-.058, -.082]], .037, DARK, 0, .003),
      P('body', quad(.085, .000, .140, .010), .024, STEEL, 0, .0015),
      guard(), trigger(),
      P('body', [[-.056, .036], [-.046, .062], [-.066, .074], [-.070, .060]], .010, STEEL, 0, .002),
      C('body', .0165, .170, .345, .052, BLACK, 0, 16), C('body', .0178, .178, .192, .052, TEAL, 0, 16), C('body', .0178, .322, .336, .052, TEAL, 0, 16),
      P('mag', [[-.072, -.096], [-.014, -.106], [-.018, -.120], [-.078, -.110]], .032, STEEL, 0, .003),
    ] },
    glock: { muzzle: [0, .052, .21], eject: [.028, .064, .05], left: [-.028, -.072, -.01], parts: [
      P('slide', [[-.052, .030], [.172, .030], [.172, .064], [.158, .072], [-.052, .072]], .032, DARK, 0, .004),
      P('slide', quad(-.038, .036, -.031, .066), .037, BLACK, 0, .001), P('slide', quad(-.023, .036, -.016, .066), .037, BLACK, 0, .001),
      P('slide', quad(-.008, .036, -.001, .066), .037, BLACK, 0, .001), P('slide', quad(.135, .036, .142, .066), .037, BLACK, 0, .001),
      P('slide', quad(.146, .072, .162, .086), .008, IVORY, 0, .0012), P('slide', quad(-.042, .072, -.022, .086), .022, BLACK, 0, .0012),
      C('slide', .0085, .170, .182, .052, BLACK),
      P('body', [[-.048, .006], [.160, .010], [.160, .032], [-.050, .032]], .030, '#b59266'),
      P('body', [[-.046, .008], [.012, .008], [-.022, -.100], [-.076, -.088]], .030, '#b59266', 0, .007),
      P('body', [[-.036, -.006], [-.004, -.006], [-.028, -.082], [-.058, -.076]], .036, '#8c6c45', 0, .003),
      P('body', quad(.095, .000, .150, .010), .024, '#8c6c45', 0, .0015),
      guard(), trigger(),
      P('mag', [[-.076, -.088], [-.018, -.101], [-.022, -.114], [-.082, -.101]], .032, BLACK, 0, .003),
    ] },
    knife: { muzzle: [0, .02, .25], eject: [0, 0, 0], left: null, parts: [
      P('body', [[.045, .000], [.205, .000], [.262, .030], [.190, .042], [.150, .034], [.045, .034]], .009, SILVER, 0, .0025),
      P('body', [[.050, .000], [.200, .000], [.250, .025], [.195, .012], [.050, .012]], .012, '#dfe4ea', 0, .0012),
      P('body', quad(.070, .020, .170, .026), .012, STEEL, 0, .001),
      P('body', [[.150, .034], [.158, .046], [.166, .035]], .007, SILVER, 0, .001), P('body', [[.130, .034], [.138, .045], [.146, .034]], .007, SILVER, 0, .001),
      P('body', [[.110, .034], [.118, .044], [.126, .034]], .007, SILVER, 0, .001),
      P('body', quad(.030, -.022, .046, .052), .030, GOLD),
      P('body', [[-.085, -.006], [.030, -.004], [.030, .034], [-.085, .030]], .026, '#4a2f22', 0, .008),
      P('body', quad(-.070, -.008, -.058, .034), .032, BLACK, 0, .002), P('body', quad(-.046, -.008, -.034, .035), .032, BLACK, 0, .002),
      P('body', quad(-.022, -.008, -.010, .036), .032, BLACK, 0, .002), P('body', quad(.002, -.008, .014, .037), .032, BLACK, 0, .002),
      P('body', [[-.108, -.010], [-.084, -.012], [-.084, .034], [-.108, .028]], .030, GOLD),
      C('body', .0050, -.100, -.092, .012, BLACK, .018, 8), C('body', .0050, .018, .026, .016, GOLD, .015, 8),
    ] },
  };
  for (const m of Object.values(MODELS)) m.count = m.parts.length;

  // Grenades: body, cap, spoon, pin ring and painted bands. `trigger` is the pin that gets pulled.
  const nadeModel = (shell, band, tall) => ({ muzzle: [0, 0, 0], eject: [0, 0, 0], left: null, parts: [
    C('body', .036, -.01, -.01 + tall, .02, shell, 0, 14), C('body', .030, -.022, -.01, .02, DARK, 0, 14),
    C('body', .030, -.01 + tall, .002 + tall, .02, DARK, 0, 14), C('body', .0372, .01, .022, .02, band, 0, 14),
    C('body', .0372, .034, .042, .02, band, 0, 14), C('body', .016, .002 + tall, .024 + tall, .02, SILVER, 0, 10),
    P('body', [[.010 + tall, .034], [.026 + tall, .040], [-.004 + tall, .068], [-.030, .062], [-.028, .056], [-.008 + tall, .060]], .014, STEEL, 0, .002),
    P('trigger', quad(.016 + tall, .042, .022 + tall, .066), .030, GOLD, 0, .0015),
    P('trigger', quad(.022 + tall, .060, .044 + tall, .066), .006, SILVER, 0, .001),
  ] });
  const NADE_MODELS = { flash: nadeModel('#8d939c', TEAL, .085), smoke: nadeModel(OLIVE, IVORY, .100), he: nadeModel('#5d6b3a', GOLD, .070) };

  function bevelled(THREE, points, width, bevel) {
    const shape = new THREE.Shape(points.map(([u, v]) => new THREE.Vector2(u, v)));
    const depth = Math.max(.001, width - bevel * 2);
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelOffset: -bevel,
      bevelThickness: bevel, bevelSegments: 2, curveSegments: 6 });
    g.translate(0, 0, -depth / 2);
    g.rotateY(Math.PI / 2);                                  // shape x becomes forward (-z)
    g.computeVertexNormals();
    return g;
  }
  // Colour each vertex: bevel faces (tilted normals) catch the light as worn edges; uv for the skin.
  function paint(THREE, geometry, hex) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    const p = g.attributes.position, n = g.attributes.normal, color = new Float32Array(p.count * 3), uv = new Float32Array(p.count * 2);
    const base = Art.linear(THREE, hex);
    for (let i = 0; i < p.count; i++) {
      const axes = [n.getX(i), n.getY(i), n.getZ(i)].filter(v => Math.abs(v) > .3).length;
      const k = axes > 1 ? 1.75 : n.getY(i) < -.6 ? .72 : 1, add = axes > 1 ? .035 : 0;
      color.set([base.r * k + add, base.g * k + add, base.b * k + add], i * 3);
      uv.set([-p.getZ(i) * 2.4 + p.getX(i), Math.max(.02, Math.min(.98, p.getY(i) * 3.2 + .5))], i * 2);
    }
    g.setAttribute('color', new THREE.BufferAttribute(color, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return g;
  }
  function partGeometry(THREE, part) {
    let g;
    if (part.points) {
      g = bevelled(THREE, part.points, part.width, Math.min(part.bevel, part.width * .3));
      g.translate(part.x, 0, 0);
    } else {
      g = new THREE.CylinderGeometry(part.r, part.r, part.u1 - part.u0, part.seg);
      g.rotateX(-Math.PI / 2);
      g.translate(part.x, part.v, -(part.u0 + part.u1) / 2);
    }
    return paint(THREE, g, part.color);
  }

  // The same silhouette for the hands of other operators: flat extrusions, a tenth of the triangles.
  function lowGeometry(THREE, id) {
    const model = MODELS[id] || NADE_MODELS[id];
    return Art.mergeGeometries(THREE, model.parts.filter(p => p.width === undefined ? p.r > .008 : p.width >= .012).map(p => {
      let g;
      if (p.points) {
        g = new THREE.ExtrudeGeometry(new THREE.Shape(p.points.map(([u, v]) => new THREE.Vector2(u, v))), { depth: p.width, bevelEnabled: false });
        g.translate(0, 0, -p.width / 2);
        g.rotateY(Math.PI / 2);
        g.computeVertexNormals();
        g.translate(p.x, 0, 0);
      } else {
        g = new THREE.CylinderGeometry(p.r, p.r, p.u1 - p.u0, 6);
        g.rotateX(-Math.PI / 2);
        g.translate(p.x, p.v, -(p.u0 + p.u1) / 2);
      }
      return { geometry: paint(THREE, g, p.color) };
    }));
  }

  // A gloved hand: palm, four two-joint fingers, thumb, knuckle pad, cuff and sleeve.
  function hand(THREE, support, sleeveColor) {
    const parts = [], glove = '#3a2b24', pad = '#8a5a34', m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const add = (geometry, x, y, z, rx, ry, rz, hex) => {
      m.compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
      geometry.applyMatrix4(m);
      parts.push({ geometry: paint(THREE, geometry, hex) });
    };
    const block = (w, h, d, bevel = .008) => {
      const g = bevelled(THREE, quad(-d / 2, -h / 2, d / 2, h / 2), w, bevel);
      return g;
    };
    const side = support ? -1 : 1;
    add(block(.030, .078, .070, .012), side * .026, -.040, .022, 0, 0, side * .06, glove);                 // palm
    for (let i = 0; i < 4; i++) {
      const y = -.010 - i * .021;
      if (support) {
        add(block(.040, .019, .022, .007), -.010, y + .012, -.014 - i * .002, 0, .15, 0, glove);
        add(block(.018, .019, .034, .007), .018, y + .014, -.022, 0, -.3, 0, glove);
      } else if (i === 0) {
        add(block(.018, .018, .048, .007), .022, .000, -.022, .05, .14, 0, glove);                          // trigger finger
        add(block(.018, .016, .032, .006), .010, -.006, -.052, .1, .55, 0, glove);
      } else {
        add(block(.042, .019, .022, .007), .004, y, -.030 + i * .004, 0, -.2, 0, glove);
        add(block(.018, .019, .032, .007), -.022, y - .002, -.022 + i * .004, 0, .35, 0, glove);
      }
      add(block(.012, .014, .018, .004), side * .044, y - .004, .004, 0, 0, 0, pad);                         // knuckle pads
    }
    add(block(.024, .026, .060, .010), -side * .022, .006, .010, -.25, -side * .25, 0, glove);             // thumb
    const cuff = new THREE.CylinderGeometry(.037, .040, .045, 12);
    add(cuff, side * .040, -.072, .082, 1.0, 0, -side * .38, pad);
    const sleeve = new THREE.CylinderGeometry(.043, .068, .34, 12);
    add(sleeve, side * .100, -.160, .222, 1.0, 0, -side * .38, sleeveColor);
    const stripe = new THREE.CylinderGeometry(.050, .052, .018, 12);
    add(stripe, side * .066, -.106, .136, 1.0, 0, -side * .38, '#e9dfc6');
    return Art.mergeGeometries(THREE, parts);
  }

  const spring = () => ({ x: 0, v: 0 });
  // Critically damped, exact for any frame length.
  function damp(s, target, w, dt) {
    const e = Math.exp(-w * dt), d = s.x - target, t = (s.v + w * d) * dt;
    s.v = (s.v - w * t) * e;
    s.x = target + (d + t) * e;
    return s.x;
  }
  const ease = t => t * t * (3 - 2 * t);
  const window01 = (t, a, b) => Math.max(0, Math.min(1, (t - a) / (b - a)));

  function create(THREE, scene) {
    const skin = Art.texture(THREE, Art.wear());
    const material = new THREE.MeshPhongMaterial({ map: skin, vertexColors: true, shininess: 48, specular: 0x6a5e50 });
    const sun = new THREE.DirectionalLight(0xffe2b6, 1.05), rim = new THREE.DirectionalLight(0x8fb4ff, .55);
    sun.position.set(-1, 1.6, .7); rim.position.set(1.4, .4, -1);
    scene.add(new THREE.HemisphereLight(0xfff0dd, 0x5a4a66, .82), sun, rim);
    const hands = [hand(THREE, false, '#2c4470'), hand(THREE, true, '#2c4470')];
    const rig = new THREE.Group();
    scene.add(rig);

    const guns = {};
    for (const [id, model] of Object.entries({ ...MODELS, ...NADE_MODELS })) {
      const group = new THREE.Group(), nodes = {};
      for (const name of ['body', 'slide', 'mag', 'trigger', 'scope']) {
        const list = model.parts.filter(p => p.node === name);
        if (!list.length) continue;
        const node = new THREE.Group();
        node.add(new THREE.Mesh(Art.mergeGeometries(THREE, list.map(p => ({ geometry: partGeometry(THREE, p) }))), material));
        group.add(nodes[name] = node);
      }
      const place = (geometry, x, y, z) => {
        const node = new THREE.Group(), mesh = new THREE.Mesh(geometry, material);
        node.add(mesh); node.position.set(x, y, z); node.userData.home = [x, y, z];
        group.add(node);
        return node;
      };
      nodes.rightHand = id === 'knife' ? place(hands[0], 0, .026, .018) : place(hands[0], 0, 0, 0);
      const l = model.left;
      nodes.leftHand = l ? place(hands[1], l[0], l[1], -l[2]) : place(hands[1], -.30, -.13, .02);
      // Grenades are held upright: their profiles run along the gun's forward axis.
      if (NADE_MODELS[id]) for (const name of ['body', 'trigger']) if (nodes[name]) nodes[name].children[0].rotation.x = Math.PI / 2 * .8;
      group.visible = false;
      rig.add(group);
      guns[id] = { group, nodes, model };
    }

    // Muzzle flash: two crossed additive quads.
    const flashMap = Art.texture(THREE, Art.atlas(), false);
    const flashGeometry = new THREE.PlaneGeometry(.2, .2);
    {
      const [u0, v0, u1, v1] = Art.rect('flash'), uv = flashGeometry.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) ? u1 : u0, uv.getY(i) ? v1 : v0);
    }
    const flash = new THREE.Mesh(flashGeometry, new THREE.MeshBasicMaterial({ map: flashMap, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false }));
    flash.visible = false;
    rig.add(flash);

    const sway = { x: spring(), y: spring() }, kick = { z: spring(), p: spring(), r: spring() }, lean = spring(), dip = spring();
    let current = null, bob = 0, inspectAt = -9, slashAt = -9, heavy = false, flashAt = -9, tossAt = -9, side = 1, wasAir = false;

    function fire(t, weapon) {
      const w = WEAPONS[weapon];
      inspectAt = -9;
      side = -side;
      kick.z.v += .75 * w.kick; kick.p.v += 2.1 * w.kick; kick.r.v += side * .8 * w.kick;
      if (w.kind === 'gun') flashAt = t;
    }
    const inspect = t => { inspectAt = t; };
    const toss = t => { tossAt = t; inspectAt = -9; };
    const slash = (t, isHeavy) => { slashAt = t; heavy = isHeavy; inspectAt = -9; };

    /* s: { weapon, t, dt, drawn (0..1), reload (0..1|null), lands, bolt (0..1|null), speed, grounded, lookX, lookY,
       strafe, hidden, reduced } */
    function update(s) {
      const dt = Math.min(.05, s.dt);
      if (s.weapon !== current) {
        if (current) guns[current].group.visible = false;
        current = s.weapon; inspectAt = slashAt = -9;
        guns[current].group.visible = true;
      }
      const gun = guns[current], n = gun.nodes, calm = s.reduced ? .25 : 1;
      rig.visible = !s.hidden;
      const moving = s.grounded ? Math.min(1, s.speed / 4.5) : 0;
      bob += dt * (3 + s.speed * 2.1);
      if (wasAir && s.grounded) dip.v -= .7 * calm;
      wasAir = !s.grounded;
      const limit = 2.2 * Math.PI / 180, clamp = v => Math.max(-limit, Math.min(limit, v));
      damp(sway.x, clamp(s.lookX * .0035) * calm, 14, dt);
      damp(sway.y, clamp(s.lookY * .0035) * calm, 14, dt);
      damp(kick.z, 0, 20, dt); damp(kick.p, 0, 18, dt); damp(kick.r, 0, 16, dt);
      damp(lean, -s.strafe * 1.5 * Math.PI / 180 * calm, 10, dt);
      damp(dip, 0, 11, dt);

      const pistol = WEAPONS[current].slot === 2, knife = current === 'knife', nade = WEAPONS[current].kind === 'nade';
      const home = nade ? [.15, -.135, -.34] : knife ? [.14, -.125, -.32] : pistol ? [.12, -.122, -.345] : current === 'awp' ? [.145, -.19, -.40] : [.135, -.165, -.38];
      let x = home[0] + Math.sin(bob * .5) * .008 * moving * calm;
      let y = home[1] - Math.abs(Math.cos(bob * .5)) * .007 * moving * calm + Math.sin(s.t * 1.7) * .0016 * calm + dip.x * .1;
      let z = home[2] + kick.z.x * .07;
      let rx = sway.y.x + kick.p.x * .08 + (s.grounded ? 0 : -.03), ry = sway.x.x + (knife ? .28 : .035), rz = lean.x + kick.r.x * .05 + (knife ? -.15 : 0);
      for (const node of Object.values(n)) {
        const h = node.userData.home;
        node.position.set(h ? h[0] : 0, h ? h[1] : 0, h ? h[2] : 0);
        node.rotation.set(0, 0, 0);
      }
      const draw = ease(Math.max(0, Math.min(1, s.drawn)));
      y -= (1 - draw) * .24; rx -= (1 - draw) * .9;

      // Slide blows back with each shot; the trigger follows.
      const since = s.t - flashAt;
      if (n.slide && pistol && since >= 0 && since < .09) n.slide.position.z += .045 * Math.sin(since / .09 * Math.PI);
      if (n.slide && current !== 'awp' && !pistol && since >= 0 && since < .07) n.slide.position.z += .05 * Math.sin(since / .07 * Math.PI);
      if (since >= 0 && since < .1) n.trigger && (n.trigger.rotation.x = -.3);

      if (s.reload !== null) {
        const r = s.reload, seat = s.lands;
        const tilt = ease(window01(r, 0, .14)) * (1 - ease(window01(r, .86, 1)));
        rz += tilt * .48; rx += tilt * .22; x -= tilt * .03; y += tilt * .02;
        const out = ease(window01(r, .12, .28)), back = ease(window01(r, seat - .22, seat));
        if (n.mag) {
          const drop = r < seat - .22 ? out : 1 - back;
          n.mag.position.y -= drop * (pistol ? .22 : .30);
          n.mag.position.z += drop * .04;
          n.mag.rotation.x = -drop * .7;
          // The left hand carries the fresh magazine up.
          const carry = ease(window01(r, .1, .25)) * (1 - ease(window01(r, seat, seat + .1)));
          const home2 = n.leftHand.userData.home;
          n.leftHand.position.set(home2[0] * (1 - carry), home2[1] * (1 - carry) + (-.11 - drop * .24) * carry, home2[2] * (1 - carry) + (-.1) * carry);
        }
        if (r >= seat && r < seat + .06) y += .012 * Math.sin((r - seat) / .06 * Math.PI);        // the tick
        const rack = Math.sin(window01(r, seat + .08, seat + .24) * Math.PI);
        if (n.slide) n.slide.position.z += rack * .06;
        if (rack > 0 && n.slide && !pistol && current !== 'awp') n.leftHand.position.set(n.leftHand.position.x * (1 - rack), n.leftHand.position.y * (1 - rack) + .05 * rack, n.leftHand.position.z * (1 - rack) - .02 * rack);
      }
      if (s.bolt !== null && current === 'awp' && s.reload === null) {
        const b = s.bolt, hold = ease(window01(b, .12, .3)) * (1 - ease(window01(b, .78, .96)));
        const pull = ease(window01(b, .32, .48)) * (1 - ease(window01(b, .58, .74)));
        rz += hold * .34; rx += hold * .07;
        n.slide.position.z += pull * .085; n.slide.position.y += hold * .014;
        n.rightHand.position.set(.055 * hold, .060 * hold, -.015 * hold + pull * .085);
      }
      const look = s.t - inspectAt;
      if (look >= 0 && look < 2.6) {
        const k = look / 2.6, on = ease(window01(k, 0, .16)) * (1 - ease(window01(k, .84, 1)));
        if (knife || current === 'deagle') {
          x -= on * .07; y += on * .05; z -= on * .02;
          rx += ease(window01(k, .18, .72)) * Math.PI * 2; ry += on * .6;
          n.leftHand.position.y -= on * .2;
        } else {
          x -= on * .10; y += on * .035;
          const flip = ease(window01(k, .45, .6));
          ry += on * (.95 - flip * .5); rz += on * (-.55 + flip * 1.35); rx += on * .12;
        }
      }
      const swing = (s.t - slashAt) / (heavy ? .62 : .34);
      if (swing >= 0 && swing < 1) {
        if (heavy) {
          const back = Math.sin(window01(swing, 0, .35) * Math.PI / 2) * (1 - window01(swing, .35, .5));
          const jab = Math.sin(window01(swing, .35, 1) * Math.PI);
          z += back * .08 - jab * .2; x -= jab * .12; rx -= back * .3; ry += jab * .25;
        } else {
          const a = Math.sin(swing * Math.PI), across = ease(swing);
          x += .09 - across * .3 * (a + .2); y += a * .05; z -= a * .12;
          rz += 1.1 - across * 2.0 * a; ry += a * .7;
        }
      }
      if (nade) {
        // Pull the pin with the left hand and cock the arm; the throw whips forward.
        const prime = ease(Math.max(0, Math.min(1, s.prime || 0)));
        const near = ease(window01(prime, 0, .45)), pull = ease(window01(prime, .5, .9));
        n.leftHand.position.set(-.30 + .25 * near - .12 * pull, -.13 + .17 * near, .02 - .02 * near);
        if (n.trigger) { n.trigger.position.x -= pull * .09; n.trigger.visible = pull < .95; }
        x += prime * .03; y += prime * .03; z += prime * .05; rx += prime * .25;
      }
      const thrown = (s.t - tossAt) / .32;
      if (thrown >= 0 && thrown < 1) {
        const a = Math.sin(thrown * Math.PI);
        z -= a * .22; y += a * .09; x -= a * .08; rx -= a * .9;
      }
      gun.group.position.set(x, y, z);
      gun.group.rotation.set(rx, ry, rz);

      const flare = s.t - flashAt;
      flash.visible = flare >= 0 && flare < .05 && !s.hidden;
      if (flash.visible) {
        const m = gun.model.muzzle;
        gun.group.updateMatrix();
        flash.position.set(m[0], m[1], -m[2] - .02).applyMatrix4(gun.group.matrix);
        flash.rotation.z = flashAt * 97;
        flash.scale.setScalar((WEAPONS[current].silenced ? .34 : current === 'awp' ? 1.5 : 1) * (1 - flare * 8));
      }
    }
    // Muzzle and ejection port in view space (for tracers and brass).
    function anchor(out, which) {
      const gun = guns[current || 'ak'], m = gun.model[which];
      gun.group.updateMatrix();
      return out.set(m[0], m[1], -m[2]).applyMatrix4(gun.group.matrix);
    }
    // Every gun visible for one compile pass behind the loading card.
    function prewarm(fn) {
      for (const g of Object.values(guns)) g.group.visible = true;
      flash.visible = true;
      fn();
      for (const g of Object.values(guns)) g.group.visible = false;
      flash.visible = false;
      if (current) guns[current].group.visible = true;
    }
    return { update, fire, inspect, slash, toss, anchor, prewarm, guns };
  }

  globalThis.ArenaViewmodel = Object.freeze({ MODELS, NADE_MODELS, create, damp, lowGeometry });
})();
