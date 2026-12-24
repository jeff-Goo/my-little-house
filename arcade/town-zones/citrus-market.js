(() => {
  'use strict';

  const C = {
    stone: '#b4aa9b', coping: '#ccc2b2', cream: '#f7ecd6', crimson: '#c05548', timber: '#a6774e',
    foliage: '#5d9553', glass: '#ffd88a', walnut: '#735648', copper: '#c98d58', celadon: '#b5dfd0',
    marigold: '#ebb556', lemon: '#f5ce54', rose: '#e29e84', ivory: '#f8ecd6', lavender: '#b7a5cb',
    candle: '#FFD28A', lantern: '#FFB65C'
  };
  const G = -1.2;
  // Two stepped terraces behind the promenade; stalls on the lower, citrus trees on the upper.
  const LOW = { x0: 27.6, x1: 40.4, z0: 28.7, z1: 32.6, top: G + 0.32 };
  const HIGH = { x0: 27.6, x1: 40.4, z0: 32.6, z1: 36.4, top: G + 0.74 };
  const STALLS = [29.8, 34, 38.2];
  const TREES = [29.2, 32, 36, 38.8];
  const TABLE = { x: 34, z: 27 };

  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // Quad wound so its normal agrees with `hint`.
  function quad(a, b, c, d, hint) {
    let n = cross(sub(c, a), sub(d, b));
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    n = [n[0] / l, n[1] / l, n[2] / l];
    if (n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0) return [[-n[0], -n[1], -n[2]], [a, d, c, b]];
    return [n, [a, b, c, d]];
  }

  function ellipsoid(cx, cy, cz, rx, ry, rz, segs, stacks) {
    const out = [];
    const pt = (s, i) => {
      const phi = (s / stacks - 0.5) * Math.PI, a = i / segs * Math.PI * 2, c = Math.cos(phi);
      return [cx + Math.cos(a) * c * rx, cy + Math.sin(phi) * ry, cz + Math.sin(a) * c * rz];
    };
    for (let s = 0; s < stacks; s++) {
      for (let i = 0; i < segs; i++) {
        const a = pt(s, i), b = pt(s, i + 1), c = pt(s + 1, i + 1), d = pt(s + 1, i);
        out.push(quad(a, b, c, d, [(a[0] + c[0]) / 2 - cx, (a[1] + c[1]) / 2 - cy, (a[2] + c[2]) / 2 - cz]));
      }
    }
    return out;
  }

  // Pitched awnings with stripes; parity 0 = cream, 1 = crimson.
  const EAVE = LOW.top + 2.1, RIDGE = LOW.top + 2.75, FRONT = 29.0, MID = 30.3, BACK = 31.6, TH = 0.07;
  function awningFaces(parity) {
    const out = [];
    const N = 7, W = 3.5;
    for (const sx of STALLS) {
      for (let i = parity; i < N; i += 2) {
        const x0 = sx - W / 2 + i * W / N, x1 = x0 + W / N;
        for (const [ze, dir] of [[FRONT, -1], [BACK, 1]]) {
          const n = [0, 1.3, dir * 0.65];
          out.push(quad([x0, EAVE + TH, ze], [x1, EAVE + TH, ze], [x1, RIDGE + TH, MID], [x0, RIDGE + TH, MID], n));
          out.push(quad([x0, EAVE, ze], [x1, EAVE, ze], [x1, RIDGE, MID], [x0, RIDGE, MID], [0, -n[1], -n[2]]));
          // hanging valance
          out.push(quad([x0, EAVE + TH, ze], [x1, EAVE + TH, ze], [x1, EAVE - 0.16, ze], [x0, EAVE - 0.16, ze], [0, 0, dir]));
          out.push(quad([x0, EAVE + TH, ze], [x1, EAVE + TH, ze], [x1, EAVE - 0.16, ze], [x0, EAVE - 0.16, ze], [0, 0, -dir]));
        }
      }
      if (parity === 0) {
        for (const side of [-1, 1]) {
          const x = sx + side * W / 2;
          const tri = [[x, EAVE, FRONT], [x, EAVE, BACK], [x, RIDGE, MID], [x, RIDGE, MID]];
          out.push(quad(tri[0], tri[1], [x, RIDGE, MID + 0.001], tri[3], [side, 0, 0]));
        }
      }
    }
    return out;
  }

  // Heaped fruit: a 3-2-1 pyramid in each of three counter baskets.
  function fruitFaces(which) {
    const out = [];
    const y = LOW.top + 0.98;
    for (const sx of STALLS) {
      [-0.85, 0, 0.85].forEach((dx, b) => {
        if ((b === 1 ? 1 : 0) !== which) return;
        const heap = [[-0.2, 0, -0.1], [0, 0, -0.12], [0.2, 0, -0.1], [-0.2, 0, 0.1], [0, 0, 0.12], [0.2, 0, 0.1],
          [-0.1, 0.15, 0], [0.1, 0.15, 0], [0, 0.29, 0]];
        for (const [ox, oy, oz] of heap) out.push(...ellipsoid(sx + dx + ox, y + oy + 0.08, 29.75 + oz, 0.11, 0.1, 0.11, 8, 5));
      });
    }
    return out;
  }

  const TRUNK_TOP = HIGH.top + 1.3;
  function crownFaces() {
    return TREES.flatMap(x => ellipsoid(x, TRUNK_TOP + 0.55, 34.7, 0.95, 0.8, 0.95, 14, 8));
  }
  function treeFruitFaces() {
    const out = [];
    for (const x of TREES) {
      for (const [a, u] of [[-1.6, -0.2], [-2.4, 0.25], [-0.8, 0.3], [-1.3, 0.55], [-2.0, -0.45], [-0.6, -0.3]]) {
        out.push(...ellipsoid(x + Math.cos(a) * Math.cos(u) * 0.96, TRUNK_TOP + 0.55 + Math.sin(u) * 0.81,
          34.7 + Math.sin(a) * Math.cos(u) * 0.96, 0.09, 0.09, 0.09, 8, 5));
      }
    }
    return out;
  }

  houseTownZones.registerZone({
    id: 'citrus-market',

    title: { en: 'Citrus Market', zh: '金橘花市' },

    bounds: { x0: 22, x1: 54, z0: 22.32, z1: 38 },

    staticItems() {
      const s = [];
      const block = (x0, x1, y0, y1, z0, z1, color) => s.push({
        x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2, w: x1 - x0, h: y1 - y0, d: z1 - z0, color
      });

      // Stone-faced terraces with a slim coping and a plinth course.
      for (const t of [LOW, HIGH]) {
        block(t.x0, t.x1, G - 0.1, t.top - 0.1, t.z0 + 0.08, t.z1, C.stone);
        block(t.x0 - 0.06, t.x1 + 0.06, t.top - 0.12, t.top, t.z0, t.z1 + 0.02, C.coping);
        block(t.x0 - 0.04, t.x1 + 0.04, G - 0.1, G + 0.1, t.z0 + 0.03, t.z0 + 0.2, C.stone);
      }

      // Three matching stalls.
      for (const sx of STALLS) {
        for (const dx of [-1.55, 1.55]) {
          for (const z of [29.35, 31.25]) {
            block(sx + dx - 0.16, sx + dx + 0.16, LOW.top - 0.02, LOW.top + 0.18, z - 0.16, z + 0.16, C.stone);
            block(sx + dx - 0.07, sx + dx + 0.07, LOW.top + 0.16, EAVE + 0.1, z - 0.07, z + 0.07, C.timber);
          }
        }
        for (const z of [29.35, 31.25]) block(sx - 1.62, sx + 1.62, EAVE, EAVE + 0.1, z - 0.05, z + 0.05, C.timber);
        block(sx - 1.48, sx + 1.48, LOW.top, LOW.top + 0.86, 29.48, 30.04, C.timber);
        block(sx - 1.6, sx + 1.6, LOW.top + 0.84, LOW.top + 0.94, 29.4, 30.12, C.walnut);
        for (const dx of [-0.85, 0, 0.85]) {
          block(sx + dx - 0.34, sx + dx + 0.34, LOW.top + 0.92, LOW.top + 1.06, 29.52, 29.98, C.timber);
        }
        // lantern hanger
        block(sx - 0.02, sx + 0.02, EAVE - 0.28, EAVE + 0.02, 29.33, 29.37, C.walnut);
      }

      // Citrus trees in stone tubs along the back terrace.
      for (const x of TREES) {
        block(x - 0.55, x + 0.55, HIGH.top - 0.02, HIGH.top + 0.36, 34.15, 35.25, C.stone);
        block(x - 0.11, x + 0.11, HIGH.top + 0.34, TRUNK_TOP, 34.59, 34.81, C.timber);
      }

      // Perfume blending table on the promenade edge.
      block(TABLE.x - 0.45, TABLE.x + 0.45, G, G + 0.76, TABLE.z - 0.3, TABLE.z + 0.3, C.timber);
      for (let i = -1; i <= 1; i++) {
        block(TABLE.x + i * 0.24 - 0.06, TABLE.x + i * 0.24 + 0.06, G + 0.76, G + 0.98, TABLE.z - 0.06, TABLE.z + 0.06, C.celadon);
      }
      return s;
    },

    buildMeshes(ctx) {
      let made;
      for (const step of this.warmSteps(ctx)) made = step();
      return made;
    },

    // Warm-up parts (warmup.js runs one per frame); the last returns the resources.
    warmSteps(ctx) {
      let I, draws, oranges;
      return [() => {
      I = ctx.mat.translate(0, 0, 0);
      const col = h => ctx.mat.rgb(h);
      draws = [
        { mesh: ctx.mesh(awningFaces(0)), model: I, color: col(C.cream) },
        { mesh: ctx.mesh(awningFaces(1)), model: I, color: col(C.crimson) },
        { mesh: ctx.mesh(crownFaces()), model: I, color: col(C.foliage) }
      ];
      }, () => {
      oranges = ctx.mesh(fruitFaces(0).concat(treeFruitFaces()));
      }, () => {
      const petals = ctx.createDynamicBatch();
      const fx = ctx.createDynamicBatch();
      const lanterns = ctx.createDynamicBatch();

      const rng = ctx.random(20261221);
      const petalSeeds = [];
      for (let i = 0; i < 10; i++) {
        petalSeeds.push({
          bx: 29 + rng() * 10, bz: 26 + rng() * 2.4,
          sp: 0.05 + rng() * 0.06, ph: rng(), sw: 0.3 + rng() * 0.5,
          color: [C.ivory, C.rose, C.lavender, C.celadon][i % 4],
          w: 0.08 + rng() * 0.05
        });
      }

      return {
        draws,
        oranges,
        lemons: ctx.mesh(fruitFaces(1)),
        petals, fx, lanterns, petalSeeds, I
      };
      }];
    },

    drawLive(ctx, res) {
      const t = ctx.time;
      const rm = ctx.reducedMotion ? 0.15 : 1;
      const n = ctx.night || 0;

      // Gold reads as glass by colour, so force the plain material for the fruit.
      const MAT = typeof houseOutdoorFX !== 'undefined' ? houseOutdoorFX.MAT : null;
      if (MAT && ctx.setMat) ctx.setMat(MAT.DEFAULT);
      ctx.draw(res.oranges, res.I, ctx.mat.rgb(C.marigold), null, 0.06);
      ctx.draw(res.lemons, res.I, ctx.mat.rgb(C.lemon), null, 0.06);
      if (ctx.setMat) ctx.setMat();

      // drifting blossom petals
      const pitems = [];
      for (const s of res.petalSeeds) {
        const cyc = (t * s.sp * rm + s.ph) % 1;
        pitems.push({
          x: s.bx + Math.sin(t * 0.6 + s.ph * 9) * s.sw,
          y: 2.4 - cyc * 3.5,
          z: s.bz + Math.cos(t * 0.5 + s.ph * 7) * 0.3,
          w: s.w, h: 0.02, d: s.w * 0.7, color: s.color,
          ry: t * 1.2 + s.ph * 6, rx: Math.sin(t * 2 + s.ph * 5) * 0.6
        });
      }
      ctx.updateDynamicBatch(res.petals, pitems);
      ctx.drawBatch(res.petals, res.I, 0);

      // one lantern per stall
      const litems = STALLS.map(x => ({ x, y: EAVE - 0.43, z: 29.35, w: 0.24, h: 0.3, d: 0.24, color: C.glass }));
      ctx.updateDynamicBatch(res.lanterns, litems);
      ctx.drawBatch(res.lanterns, res.I, 0.2 + 0.6 * n);

      // perfume blending choreography
      const st = ctx.state;
      if (st.fxT === undefined) st.fxT = -1;
      if (st.fxT >= 0) {
        const prev = st.fxT;
        const T = (st.fxT += ctx.dt);
        const bx = TABLE.x, bz = TABLE.z;
        const fitems = [];
        if (T < 1.6) {
          const p = T / 1.6;
          for (let i = 0; i < 3; i++) {
            const ang = T * 7 + i * 2.094;
            const r = 1.5 * (1 - p) + 0.06;
            fitems.push({
              x: bx + Math.cos(ang) * r,
              y: 0.7 - p * 0.9 + Math.sin(T * 9 + i) * 0.05,
              z: bz + Math.sin(ang) * r,
              w: 0.12, h: 0.12, d: 0.12,
              color: [C.marigold, C.lavender, C.celadon][i]
            });
          }
        }
        if (T > 1.0 && T < 3.4) {
          const q = (T - 1.0) / 2.4;
          const R = q < 0.45 ? 0.25 + q * 1.6 : 0.97 + (q - 0.45) * 2.2;
          const fade = q > 0.7 ? Math.max(0.15, 1 - (q - 0.7) / 0.3) : 1;
          for (let i = 0; i < 10; i++) {
            const a = i * 0.628 + (i % 2 ? 0.3 : 0);
            const rr = R * (i < 5 ? 1 : 0.55);
            fitems.push({
              x: bx + Math.cos(a) * rr,
              y: 0.45 - (q > 0.45 ? (q - 0.45) * 1.3 : 0) + Math.sin(T * 5 + i) * 0.04,
              z: bz + Math.sin(a) * rr,
              w: 0.16 * fade, h: 0.02, d: 0.11 * fade,
              color: i % 2 ? C.candle : C.marigold, ry: a + T
            });
          }
        }
        if (prev < 1.0 && T >= 1.0) ctx.audio.chime([783.99, 1046.5], { gain: 0.35 });
        if (fitems.length) {
          ctx.updateDynamicBatch(res.fx, fitems);
          ctx.drawBatch(res.fx, res.I, 0.6);
        }
        ctx.addLight(bx, -0.3, bz, 2.0, 2.0, C.candle, 0.45 * Math.min(1, T * 2));
        if (T >= 3.4) st.fxT = -1;
      }

      if (n > 0.02) {
        for (const x of STALLS) ctx.addLight(x, LOW.top + 0.05, 29.2, 2.4, 1.8, C.lantern, 0.45 * n);
      }
    },

    blocks(x, z, radius) {
      const r = radius || 0;
      // both terraces (stalls and trees stand on them)
      if (x + r > LOW.x0 && x - r < LOW.x1 && z + r > LOW.z0 && z - r < HIGH.z1) return true;
      return Math.hypot(x - TABLE.x, z - TABLE.z) < r + 0.55;
    },

    elevation(x, z) {
      if (x >= 22 && x <= 54 && z >= 22.32 && z <= 38) return G;
      return null;
    },

    action: {
      at: [34, 25.5],
      range: 2.2,
      label: { en: 'Blend orange blossom perfume', zh: '调制橘花香' },
      run(ctx) {
        ctx.state.fxT = 0;
        ctx.audio.chime([523.25, 587.33, 659.25, 783.99, 880], { gain: 0.5 });
        ctx.stamp('citrus-market');
      }
    }
  });
})();
