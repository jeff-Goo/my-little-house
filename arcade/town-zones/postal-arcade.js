(() => {
  'use strict';

  const GY = -1.2;
  const BOUNDS = { x0: -54, x1: -22, z0: 22.32, z1: 38 };
  const C = {
    limestone: '#E6CDA5', ivory: '#F2DFC0', chestnut: '#79503C', walnut: '#49352F',
    terracotta: '#B85F43', copper: '#B87946', crimson: '#A63F43', marigold: '#E3A744',
    sage: '#739266', petrol: '#26565B', verdigris: '#438C82', canal: '#397E88',
    candle: '#FFD28A', lantern: '#FFB65C', paper: '#FFE5B5',
    moss: '#425F48', leaf: '#739266', glass: '#26565B', archShade: '#A3855F',
    amber: '#FFC46B', louver: '#26565B', shadow: '#79503C'
  };

  const box = (x0, x1, y0, y1, z0, z1, color, extra) => {
    const it = {
      x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2,
      w: x1 - x0, h: y1 - y0, d: z1 - z0, color
    };
    if (extra) Object.assign(it, extra);
    return it;
  };

  const q = (n, p0, p1, p2, p3) => {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * n[0] + ny * n[1] + nz * n[2] < 0) return [n, [p0, p3, p2, p1]];
    return [n, [p0, p1, p2, p3]];
  };
  const tri = (n, a, b, c) => [n, [a, b, c, c]];

  const BLOCK_RECTS = [
    [-39.3, -28.7, 28.9, 35.5],
    [-53.4, -52.9, 28.2, 34.2],
    [-52.85, -52.2, 28.8, 33.6],
    [-50.4, -47.6, 30.2, 31.8],
    [-26.3, -24.7, 31.25, 31.75],
    [-24.7, -23.9, 32.6, 33.4]
  ];
  const BLOCK_DISCS = [
    [-45.9, 28.7, 0.17], [-45.9, 33.7, 0.17], [-52.7, 28.7, 0.17], [-52.7, 33.7, 0.17],
    [-30.0, 27.7, 0.35], [-45.6, 26.4, 0.35],
    [-36.8, 27.6, 0.13],
    [-23.2, 26.8, 0.11], [-45.2, 35.6, 0.11],
    [-37, 35.85, 0.28], [-34, 35.85, 0.28], [-31, 35.85, 0.28]
  ];

  let archMesh = null, archRingMesh = null, roofMesh = null, gableMesh = null;
  let postboxMesh = null, boardTex = null, crestTex = null;
  let glowMesh = null;
  let perchMesh = null, letterMesh = null, flyMesh = null;
  let batchLetters = null, batchFlames = null, batchSpark = null;
  let letterItems = [], flameItems = [], sparkItems = [];
  let letterSlots = [], sparkLife = [];
  let letter = null, pulse = 0, stamped = false;

  // Five equal round arches between six stone piers.
  const BAYS = [-38, -36, -34, -32, -30];
  const PIERS = [-39, -37, -35, -33, -31, -29];
  const ARCH = { fz: 29.2, bz: 29.95, spring: 0.75, r: 0.75, top: 3.0, n: 16 };
  const archPt = (cx, r, i, z) => {
    const th = (i / ARCH.n) * Math.PI;
    return [cx + r * Math.cos(th), ARCH.spring + r * Math.sin(th), z];
  };

  // Cream spandrels and soffit of one bay.
  function archBayFaces(cx) {
    const f = [];
    for (let i = 0; i < ARCH.n; i++) {
      const a = archPt(cx, ARCH.r, i, ARCH.fz), b = archPt(cx, ARCH.r, i + 1, ARCH.fz);
      f.push(q([0, 0, -1], a, b, [b[0], ARCH.top, ARCH.fz], [a[0], ARCH.top, ARCH.fz]));
      const th = ((i + 0.5) / ARCH.n) * Math.PI;
      f.push(q([-Math.cos(th), -Math.sin(th), 0], a, b,
        archPt(cx, ARCH.r, i + 1, ARCH.bz), archPt(cx, ARCH.r, i, ARCH.bz)));
    }
    return f;
  }

  // Slightly proud stone voussoir ring.
  function archRingFaces(cx) {
    const f = [], z = ARCH.fz - 0.03;
    for (let i = 0; i < ARCH.n; i++) {
      f.push(q([0, 0, -1], archPt(cx, ARCH.r, i, z), archPt(cx, ARCH.r, i + 1, z),
        archPt(cx, ARCH.r + 0.14, i + 1, z), archPt(cx, ARCH.r + 0.14, i, z)));
    }
    return f;
  }

  // One gable roof, ridge along X, 0.4m eaves.
  function gableRoofFaces() {
    const f = [], x0 = -39.65, x1 = -28.35, eave = 3.0, ridge = 4.6, zr = 32.2, t = 0.14;
    for (const ze of [28.8, 35.6]) {
      const n = norm([0, Math.abs(zr - ze), Math.sign(ze - zr) * (ridge - eave)]);
      f.push(q(n, [x0, eave + t, ze], [x1, eave + t, ze], [x1, ridge + t, zr], [x0, ridge + t, zr]));
      f.push(q([-n[0], -n[1], -n[2]], [x0, eave, ze], [x1, eave, ze], [x1, ridge, zr], [x0, ridge, zr]));
      f.push(q([0, 0, Math.sign(ze - zr)], [x0, eave, ze], [x1, eave, ze], [x1, eave + t, ze], [x0, eave + t, ze]));
      for (const x of [x0, x1]) {
        f.push(q([x === x0 ? -1 : 1, 0, 0], [x, eave, ze], [x, eave + t, ze], [x, ridge + t, zr], [x, ridge, zr]));
      }
    }
    return f;
  }
  function norm(v) {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  }

  // Cream gable ends closing the walls up to the roof underside.
  function gableEndFaces() {
    const f = [];
    for (const x of [-39.0, -29.0]) {
      const n = [x < -34 ? -1 : 1, 0, 0];
      f.push(q(n, [x, 3.0, 29.2], [x, 3.0, 35.2], [x, 3.19, 35.2], [x, 3.19, 29.2]));
      f.push(tri(n, [x, 3.19, 29.2], [x, 3.19, 35.2], [x, 4.6, 32.2]));
    }
    // eave bands above the front and back walls
    f.push(q([0, 0, -1], [-39.25, 3.0, 29.2], [-28.75, 3.0, 29.2], [-28.75, 3.19, 29.2], [-39.25, 3.19, 29.2]));
    f.push(q([0, 0, 1], [-39.0, 3.0, 35.2], [-29.0, 3.0, 35.2], [-29.0, 3.19, 35.2], [-39.0, 3.19, 35.2]));
    return f;
  }

  function postboxFaces(px, pz) {
    const f = [], r = 0.3, y0 = -1.05, y1 = 0.35, S = 14;
    for (let i = 0; i < S; i++) {
      const a0 = (i / S) * Math.PI * 2, a1 = ((i + 1) / S) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const am = (a0 + a1) / 2;
      f.push(q([Math.cos(am), 0, Math.sin(am)],
        [px + r * c0, y0, pz + r * s0], [px + r * c1, y0, pz + r * s1],
        [px + r * c1, y1, pz + r * s1], [px + r * c0, y1, pz + r * s0]));
      f.push(tri([Math.cos(am) * 0.6, 0.8, Math.sin(am) * 0.6],
        [px + r * c0, y1, pz + r * s0], [px + r * c1, y1, pz + r * s1], [px, y1 + 0.2, pz]));
    }
    return f;
  }

  function envelopeFaces(w, h, t) {
    const f = [], hw = w / 2, hh = h / 2;
    f.push(q([0, 0, -1], [-hw, -hh, -t], [hw, -hh, -t], [hw, hh, -t], [-hw, hh, -t]));
    f.push(q([0, 0, 1], [-hw, -hh, t], [hw, -hh, t], [hw, hh, t], [-hw, hh, t]));
    f.push(tri([0, 0.4, 1], [-hw, hh, t + 0.005], [0, -hh * 0.15, t + 0.025], [hw, hh, t + 0.005]));
    f.push(q([0, -1, 0], [-hw, -hh, -t], [hw, -hh, -t], [hw, -hh, t], [-hw, -hh, t]));
    f.push(q([-1, 0, 0], [-hw, -hh, -t], [-hw, hh, -t], [-hw, hh, t], [-hw, -hh, t]));
    f.push(q([1, 0, 0], [hw, -hh, -t], [hw, hh, -t], [hw, hh, t], [hw, -hh, t]));
    return f;
  }

  function swallowFaces(spread) {
    const f = [];
    const bw = 0.07, bh = 0.07, bl = 0.2;
    f.push(q([0, 0, -1], [-bw, 0.06, -bl], [bw, 0.06, -bl], [bw, 0.06 + bh * 2, -bl * 0.4], [-bw, 0.06 + bh * 2, -bl * 0.4]));
    f.push(q([0, 1, 0], [-bw, 0.06 + bh * 2, -bl], [bw, 0.06 + bh * 2, -bl], [bw, 0.06 + bh * 2, bl], [-bw, 0.06 + bh * 2, bl]));
    f.push(q([0, -1, 0], [-bw, 0.06, -bl], [bw, 0.06, -bl], [bw, 0.06, bl], [-bw, 0.06, bl]));
    f.push(q([-1, 0, 0], [-bw, 0.06, -bl], [-bw, 0.06 + bh * 2, -bl * 0.4], [-bw, 0.06 + bh * 2, bl], [-bw, 0.06, bl]));
    f.push(q([1, 0, 0], [bw, 0.06, -bl], [bw, 0.06 + bh * 2, -bl * 0.4], [bw, 0.06 + bh * 2, bl], [bw, 0.06, bl]));
    f.push(q([0, 0, -1], [-0.05, 0.16, -bl - 0.09], [0.05, 0.16, -bl - 0.09], [0.05, 0.26, -bl - 0.05], [-0.05, 0.26, -bl - 0.05]));
    f.push(tri([0, 0, -1], [-0.02, 0.19, -bl - 0.09], [0.02, 0.19, -bl - 0.09], [0, 0.2, -bl - 0.16]));
    const ws = spread ? 0.34 : 0.12, wz = spread ? 0.02 : 0.12;
    f.push(tri([0, 1, 0], [-bw, 0.14, -0.06], [-ws, 0.16, wz], [-bw, 0.12, 0.12]));
    f.push(tri([0, 1, 0], [bw, 0.14, -0.06], [ws, 0.16, wz], [bw, 0.12, 0.12]));
    f.push(tri([0, 0.3, 1], [-0.02, 0.1, bl], [-0.09, 0.12, bl + 0.16], [-0.01, 0.09, bl + 0.05]));
    f.push(tri([0, 0.3, 1], [0.02, 0.1, bl], [0.09, 0.12, bl + 0.16], [0.01, 0.09, bl + 0.05]));
    return f;
  }

  function paintAtlas(g, w, h) {
    g.fillStyle = C.ivory;
    g.fillRect(0, 0, w, h);
    g.fillStyle = C.limestone;
    g.fillRect(8, 8, w - 16, h - 16);
    g.strokeStyle = C.walnut;
    g.lineWidth = 5;
    g.strokeRect(10, 10, w - 20, h - 20);

    g.fillStyle = C.canal;
    g.beginPath();
    g.moveTo(30, 250);
    g.bezierCurveTo(120, 200, 180, 300, 260, 240);
    g.bezierCurveTo(330, 190, 360, 260, 400, 230);
    g.lineTo(400, 260);
    g.bezierCurveTo(340, 290, 300, 230, 250, 275);
    g.bezierCurveTo(170, 330, 110, 235, 30, 285);
    g.closePath();
    g.fill();

    const roofs = [[60, 90], [130, 70], [210, 100], [300, 70], [350, 120], [90, 160], [250, 160]];
    for (let i = 0; i < roofs.length; i++) {
      const rx = roofs[i][0], ry = roofs[i][1];
      g.fillStyle = i % 2 ? C.terracotta : C.copper;
      g.fillRect(rx, ry, 42, 26);
      g.fillStyle = C.walnut;
      g.fillRect(rx + 6, ry + 26, 30, 14);
    }
    g.fillStyle = C.sage;
    for (let i = 0; i < 6; i++) g.fillRect(45 + i * 62, 200 + (i % 2) * 12, 20, 14);

    g.strokeStyle = C.crimson;
    g.lineWidth = 3;
    g.setLineDash([9, 7]);
    g.beginPath();
    g.moveTo(40, 130);
    g.quadraticCurveTo(200, 40, 380, 150);
    g.stroke();
    g.setLineDash([]);

    g.fillStyle = C.walnut;
    for (let i = 0; i < 3; i++) {
      const sx = 60 + i * 40, sy = 50 + (i % 2) * 16;
      g.beginPath();
      g.moveTo(sx, sy);
      g.quadraticCurveTo(sx + 8, sy - 7, sx + 16, sy);
      g.quadraticCurveTo(sx + 8, sy - 2, sx + 16, sy + 4);
      g.quadraticCurveTo(sx + 8, sy + 1, sx, sy);
      g.fill();
    }

    g.fillStyle = C.petrol;
    g.fillRect(280, 285, 200, 70);
    g.strokeStyle = C.marigold;
    g.lineWidth = 3;
    g.strokeRect(286, 291, 188, 58);
    g.fillStyle = C.ivory;
    g.font = 'bold 19px Georgia, serif';
    g.textAlign = 'center';
    g.fillText('GRAND SWALLOW POST', 380, 316);
    g.font = '17px Georgia, serif';
    g.fillText('燕归邮廊', 380, 342);

    const stampCols = [C.crimson, C.marigold, C.verdigris];
    for (let i = 0; i < 3; i++) {
      const sx = 40 + i * 62, sy = 300;
      g.fillStyle = C.ivory;
      g.fillRect(sx - 4, sy - 4, 52, 62);
      g.fillStyle = stampCols[i];
      g.fillRect(sx, sy, 44, 54);
      g.fillStyle = C.ivory;
      g.beginPath();
      g.moveTo(sx + 10, sy + 26);
      g.quadraticCurveTo(sx + 22, sy + 12, sx + 34, sy + 26);
      g.quadraticCurveTo(sx + 22, sy + 22, sx + 34, sy + 34);
      g.quadraticCurveTo(sx + 22, sy + 28, sx + 10, sy + 26);
      g.fill();
      g.fillStyle = C.walnut;
      g.font = '10px Georgia, serif';
      g.fillText('SUNSET', sx + 22, sy + 48);
    }

    g.fillStyle = C.walnut;
    g.font = 'italic 13px Georgia, serif';
    g.textAlign = 'left';
    g.fillText('par avion - last light collected daily', 230, 60);
    g.fillText('letters fold into swallows at dusk', 230, 80);
    g.textAlign = 'center';
  }

  function paintCrest(g, w, h) {
    g.fillStyle = '#D8C19A';
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(242,223,192,0.42)';
    g.fillRect(10, 10, w - 20, h - 20);
    g.fillStyle = 'rgba(184,146,102,0.26)';
    g.fillRect(18, 18, 66, 42);
    g.fillRect(168, 98, 72, 56);
    g.fillRect(90, 126, 84, 32);
    g.strokeStyle = 'rgba(73,53,47,0.55)';
    g.lineWidth = 8;
    g.strokeRect(7, 7, w - 14, h - 14);
    g.strokeStyle = 'rgba(38,86,91,0.55)';
    g.lineWidth = 3;
    g.strokeRect(17, 17, w - 34, h - 34);
    g.fillStyle = 'rgba(184,121,70,0.62)';
    g.fillRect(25, 25, 10, 10);
    g.fillRect(w - 35, 25, 10, 10);
    g.fillRect(25, h - 35, 10, 10);
    g.fillRect(w - 35, h - 35, 10, 10);

    const cx = w / 2, cy = 88;
    g.globalAlpha = 0.78;
    g.fillStyle = C.petrol;
    g.beginPath();
    g.moveTo(cx - 38, cy - 40);
    g.lineTo(cx + 38, cy - 40);
    g.lineTo(cx + 38, cy + 6);
    g.quadraticCurveTo(cx + 36, cy + 34, cx, cy + 48);
    g.quadraticCurveTo(cx - 36, cy + 34, cx - 38, cy + 6);
    g.closePath();
    g.fill();
    g.strokeStyle = C.copper;
    g.lineWidth = 5;
    g.stroke();
    g.strokeStyle = 'rgba(242,223,192,0.62)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(cx - 31, cy - 33);
    g.lineTo(cx + 31, cy - 33);
    g.lineTo(cx + 31, cy + 5);
    g.quadraticCurveTo(cx + 29, cy + 28, cx, cy + 40);
    g.quadraticCurveTo(cx - 29, cy + 28, cx - 31, cy + 5);
    g.closePath();
    g.stroke();

    g.fillStyle = C.ivory;
    g.beginPath();
    g.moveTo(cx - 4, cy - 2);
    g.quadraticCurveTo(cx - 24, cy - 24, cx - 39, cy - 18);
    g.quadraticCurveTo(cx - 24, cy - 12, cx - 11, cy + 4);
    g.quadraticCurveTo(cx - 22, cy + 8, cx - 28, cy + 19);
    g.quadraticCurveTo(cx - 13, cy + 15, cx - 4, cy + 9);
    g.lineTo(cx - 9, cy + 22);
    g.quadraticCurveTo(cx, cy + 15, cx + 9, cy + 22);
    g.lineTo(cx + 4, cy + 9);
    g.quadraticCurveTo(cx + 13, cy + 15, cx + 28, cy + 19);
    g.quadraticCurveTo(cx + 22, cy + 8, cx + 11, cy + 4);
    g.quadraticCurveTo(cx + 24, cy - 12, cx + 39, cy - 18);
    g.quadraticCurveTo(cx + 24, cy - 24, cx + 4, cy - 2);
    g.closePath();
    g.fill();
    g.fillStyle = C.marigold;
    g.beginPath();
    g.moveTo(cx, cy - 10);
    g.quadraticCurveTo(cx + 8, cy - 4, cx + 6, cy + 4);
    g.quadraticCurveTo(cx, cy + 8, cx - 6, cy + 4);
    g.quadraticCurveTo(cx - 8, cy - 4, cx, cy - 10);
    g.fill();
    g.globalAlpha = 1;

    g.fillStyle = 'rgba(73,53,47,0.72)';
    g.font = 'bold 15px Georgia, serif';
    g.textAlign = 'center';
    g.fillText('GRAND SWALLOW', w / 2, 33);
    g.font = 'italic 12px Georgia, serif';
    g.fillText('POST OFFICE', w / 2, 152);
    g.fillStyle = 'rgba(184,121,70,0.65)';
    g.fillRect(w / 2 - 70, 146, 14, 2);
    g.fillRect(w / 2 + 56, 146, 14, 2);

    g.fillStyle = 'rgba(216,193,154,0.85)';
    g.beginPath(); g.moveTo(46, 118); g.quadraticCurveTo(60, 114, 66, 130); g.lineTo(48, 134); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(196, 40); g.quadraticCurveTo(212, 38, 210, 54); g.lineTo(194, 52); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(118, 19); g.lineTo(134, 21); g.lineTo(126, 35); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(64, 138); g.lineTo(82, 134); g.lineTo(78, 152); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(178, 116); g.lineTo(194, 112); g.lineTo(190, 126); g.closePath(); g.fill();
  }

  function staticItems() {
    const it = [];
    const B = box;
    const STONE = '#9a8f80', CREAM = '#f3e3c2';
    it.push(B(-39.3, -28.7, -1.2, -0.85, 28.9, 35.5, STONE));
    // Six stone piers on 0.35m plinths, with impost caps at the springline.
    for (const x of PIERS) {
      it.push(B(x - 0.25, x + 0.25, -0.87, ARCH.spring, 29.18, ARCH.bz, STONE));
      it.push(B(x - 0.35, x + 0.35, -0.87, -0.5, 29.0, 29.6, STONE));
      it.push(B(x - 0.3, x + 0.3, ARCH.spring - 0.1, ARCH.spring, 29.12, 29.4, STONE));
      it.push(B(x - 0.25, x + 0.25, ARCH.spring, ARCH.top, ARCH.fz, ARCH.bz, CREAM));
    }
    // Back wall of the arcade, side walls and rear wall.
    it.push(B(-39.0, -29.0, -0.85, ARCH.top, ARCH.bz, 30.15, CREAM));
    it.push(B(-29.4, -29.0, -0.85, 3.0, 29.95, 35.2, CREAM));
    it.push(B(-39.0, -38.6, -0.85, 3.0, 29.95, 35.2, CREAM));
    it.push(B(-39, -29, -0.85, 3.0, 34.8, 35.2, CREAM));
    // Solid ridge cap.
    it.push(B(-39.72, -28.28, 4.68, 4.86, 32.02, 32.38, '#a0482f'));
    // One lantern under each arch.
    for (const x of BAYS) {
      it.push(B(x - 0.02, x + 0.02, 1.15, 1.52, 29.38, 29.42, C.walnut));
      it.push(B(x - 0.14, x + 0.14, 1.12, 1.18, 29.26, 29.54, C.walnut));
      it.push(B(x - 0.1, x + 0.1, 0.86, 1.13, 29.3, 29.5, '#ffd27a'));
      it.push(B(x - 0.12, x + 0.12, 0.82, 0.87, 29.28, 29.52, C.walnut));
    }
    // Arcade bays: the post door in the middle, shuttered windows beside it.
    for (const x of BAYS) {
      if (x === -34) {
        it.push(B(x - 0.5, x + 0.5, -0.85, 0.75, 29.9, 29.96, C.walnut));
        it.push(B(x + 0.22, x + 0.3, -0.1, 0.0, 29.87, 29.91, C.copper));
      } else {
        it.push(B(x - 0.44, x + 0.44, -0.2, 0.72, 29.91, 29.96, C.walnut));
        it.push(B(x - 0.5, x + 0.5, -0.3, -0.2, 29.84, 29.96, STONE));
      }
    }
    const eastWinZ = [31.05, 33.25];
    for (let i = 0; i < 2; i++) {
      const zc = eastWinZ[i], z0 = zc - 0.45, z1 = zc + 0.45;
      it.push(B(-28.98, -28.95, 0.64, 1.74, z0 + 0.05, z1 - 0.05, C.glass));
      it.push(B(-29.0, -28.76, 0.54, 1.8, z0 - 0.14, z0 + 0.05, C.limestone));
      it.push(B(-29.0, -28.76, 0.54, 1.8, z1 - 0.05, z1 + 0.14, C.limestone));
      it.push(B(-29.0, -28.74, 1.74, 1.96, z0 - 0.16, z1 + 0.16, C.limestone));
      it.push(B(-29.0, -28.72, 1.96, 2.04, z0 - 0.22, z1 + 0.22, C.ivory));
      it.push(B(-29.0, -28.76, 0.56, 0.64, z0 - 0.14, z1 + 0.14, C.ivory));
      it.push(B(-28.93, -28.89, 0.65, 1.73, zc - 0.03, zc + 0.03, C.walnut));
      it.push(B(-28.93, -28.89, 1.17, 1.23, z0 + 0.06, z1 - 0.06, C.walnut));
      it.push(B(-28.78, -28.68, 1.82, 2.02, zc - 0.09, zc + 0.09, C.ivory));
      it.push(B(-29.03, -28.57, 0.44, 0.54, z0 - 0.26, z1 + 0.26, C.ivory));
      it.push(B(-29.0, -28.64, 0.34, 0.44, z0 - 0.16, z1 + 0.16, C.limestone));
      it.push(B(-28.96, -28.66, 0.16, 0.34, z0 - 0.12, z0 + 0.04, C.ivory));
      it.push(B(-28.96, -28.66, 0.16, 0.34, z1 - 0.04, z1 + 0.12, C.ivory));
      for (let s = -1; s <= 1; s += 2) {
        const zs = s < 0 ? zc - 1.07 : zc + 0.61, ze = zs + 0.46;
        it.push(B(-29.0, -28.83, 0.58, 1.84, zs, ze, C.petrol));
        it.push(B(-28.835, -28.8, 0.58, 0.68, zs, ze, C.louver));
        it.push(B(-28.835, -28.8, 1.74, 1.84, zs, ze, C.louver));
        it.push(B(-28.835, -28.8, 0.58, 1.84, zs, zs + 0.06, C.louver));
        it.push(B(-28.835, -28.8, 0.58, 1.84, ze - 0.06, ze, C.louver));
        for (let l = 0; l < 7; l++) {
          const ly = 0.76 + l * 0.14;
          it.push(B(-28.85, -28.8, ly, ly + 0.055, zs + 0.08, ze - 0.08, C.louver));
        }
        const hz = s < 0 ? ze - 0.09 : zs + 0.03;
        it.push(B(-28.835, -28.79, 0.72, 0.82, hz, hz + 0.06, C.copper));
        it.push(B(-28.835, -28.79, 1.56, 1.66, hz, hz + 0.06, C.copper));
      }
    }

    it.push(B(-34.6, -33.4, -0.85, 1.2, 35.18, 35.26, C.walnut));
    const potX = [-37, -34, -31];
    for (let i = 0; i < 3; i++) {
      const x = potX[i];
      it.push(B(x - 0.24, x + 0.24, -1.2, -0.9, 35.62, 36.08, C.terracotta));
      it.push(B(x - 0.3, x + 0.3, -0.9, -0.62, 35.56, 36.14, C.sage));
    }

    it.push({ x: -49.3, y: 2.91, z: 31.2, w: 8.2, h: 0.14, d: 6.4, type: 'roof', color: C.terracotta });
    it.push(B(-53.3, -45.3, 2.7, 2.86, 31.05, 31.35, C.chestnut));
    const gp = [[-45.9, 28.7], [-45.9, 33.7], [-52.7, 28.7], [-52.7, 33.7]];
    for (let i = 0; i < 4; i++) {
      it.push(B(gp[i][0] - 0.11, gp[i][0] + 0.11, -1.2, 2.86, gp[i][1] - 0.11, gp[i][1] + 0.11, C.chestnut));
      it.push(B(gp[i][0] - 0.11, gp[i][0] + 0.11, 2.62, 2.84, gp[i][1] - 0.4, gp[i][1] + 0.4, C.chestnut));
    }
    it.push(B(-53.4, -52.9, -1.2, 2.75, 28.2, 34.2, C.limestone));
    it.push(B(-52.85, -52.3, -0.8, 2.2, 28.8, 33.6, C.walnut));
    const cabZ = [29.2, 30.4, 31.6, 32.8];
    for (let i = 0; i < 4; i++) {
      it.push(B(-52.32, -52.26, 0.1, 1.7, cabZ[i] - 0.35, cabZ[i] + 0.35, C.marigold));
      it.push(B(-52.32, -52.26, 1.78, 1.86, cabZ[i] - 0.4, cabZ[i] + 0.4, C.chestnut));
      it.push(B(-52.25, -52.22, 0.88, 0.94, cabZ[i] - 0.32, cabZ[i] + 0.32, C.chestnut));
      it.push(B(-52.25, -52.22, 0.13, 1.67, cabZ[i] - 0.03, cabZ[i] + 0.03, C.chestnut));
    }
    it.push(B(-50.4, -47.6, 0.55, 0.68, 30.2, 31.8, C.chestnut));
    it.push(B(-50.3, -50.1, -1.2, 0.55, 30.3, 30.5, C.chestnut));
    it.push(B(-47.9, -47.7, -1.2, 0.55, 30.3, 30.5, C.chestnut));
    it.push(B(-50.3, -50.1, -1.2, 0.55, 31.5, 31.7, C.chestnut));
    it.push(B(-47.9, -47.7, -1.2, 0.55, 31.5, 31.7, C.chestnut));
    it.push(B(-49.9, -49.4, 0.68, 1.0, 30.5, 30.95, C.ivory));
    it.push(B(-49.2, -48.7, 0.68, 0.92, 31.0, 31.5, C.chestnut));
    it.push(B(-48.4, -48.0, 0.68, 0.72, 30.6, 31.0, C.ivory));
    it.push(B(-48.15, -48.05, 0.72, 0.8, 31.2, 31.3, C.ivory));

    const pb = [[-30.0, 27.7], [-45.6, 26.4]];
    for (let i = 0; i < 2; i++) {
      const x = pb[i][0], z = pb[i][1];
      it.push(B(x - 0.36, x + 0.36, -1.2, -1.05, z - 0.36, z + 0.36, C.limestone));
      it.push({ x, y: 0.14, z, w: 0.64, h: 0.08, d: 0.64, color: C.marigold });
      it.push({ x, y: 0.14, z, w: 0.64, h: 0.08, d: 0.64, ry: Math.PI / 4, color: C.marigold });
      it.push(B(x - 0.17, x + 0.17, 0.24, 0.29, z - 0.31, z - 0.25, C.walnut));
      it.push(B(x - 0.1, x + 0.1, 0.26, 0.34, z - 0.33, z - 0.27, C.ivory));
    }

    it.push(B(-36.86, -36.74, -1.2, 2.5, 27.54, 27.66, C.chestnut));
    it.push(B(-37.05, -36.55, 2.42, 2.5, 27.56, 27.64, C.chestnut));
    it.push(B(-36.84, -36.76, 2.5, 2.56, 27.56, 27.64, C.copper));

    const lp = [[-23.2, 26.8], [-45.2, 35.6]];
    for (let i = 0; i < 2; i++) {
      const x = lp[i][0], z = lp[i][1];
      it.push(B(x - 0.05, x + 0.05, -1.2, 2.3, z - 0.05, z + 0.05, C.chestnut));
      it.push(B(x - 0.16, x + 0.16, 2.0, 2.34, z - 0.16, z + 0.16, C.marigold));
      it.push(B(x - 0.2, x + 0.2, 2.34, 2.42, z - 0.2, z + 0.2, C.walnut));
      it.push(B(x - 0.12, x + 0.12, -1.2, -1.05, z - 0.12, z + 0.12, C.limestone));
    }
    it.push(B(-49.06, -48.94, 2.3, 2.62, 31.14, 31.26, C.chestnut));
    it.push(B(-49.13, -48.87, 2.06, 2.32, 31.07, 31.33, C.marigold));
    it.push(B(-49.17, -48.83, 2.32, 2.4, 31.03, 31.37, C.walnut));

    it.push(B(-26.3, -24.7, -0.45, -0.35, 31.25, 31.75, C.chestnut));
    it.push(B(-26.2, -26.0, -1.2, -0.45, 31.3, 31.7, C.chestnut));
    it.push(B(-25.0, -24.8, -1.2, -0.45, 31.3, 31.7, C.chestnut));
    it.push(B(-26.3, -24.7, -0.35, 0.15, 31.65, 31.75, C.chestnut));
    it.push(B(-24.6, -24.0, -1.2, -0.7, 32.7, 33.3, C.chestnut));
    it.push(B(-24.5, -24.1, -0.7, -0.3, 32.8, 33.2, C.ivory));
    it.push(B(-24.45, -24.15, -0.3, -0.05, 32.85, 33.15, C.ivory));
    it.push(B(-25.6, -25.2, -1.2, -0.95, 33.2, 33.6, C.terracotta));
    it.push(B(-25.66, -25.14, -0.95, -0.68, 33.14, 33.66, C.sage));

    it.push(B(-39.1, -38.98, 0.62, 2.38, 30.9, 31.02, C.walnut));
    it.push(B(-39.1, -38.98, 0.62, 2.38, 33.38, 33.5, C.walnut));
    it.push(B(-39.1, -38.98, 0.62, 0.74, 30.9, 33.5, C.walnut));
    it.push(B(-39.1, -38.98, 2.26, 2.38, 30.9, 33.5, C.walnut));
    return it;
  }

  function buildMeshes(ctx) {
    let made;
    for (const step of warmSteps(ctx)) made = step();
    return made;
  }

  // Warm-up parts (warmup.js runs one per frame); the last returns the resources.
  function warmSteps(ctx) {
    const M = ctx.mat;
    const ident = M.translate(0, 0, 0);
    return [() => {
    archMesh = ctx.geom.merge(BAYS.map(archBayFaces));
    archRingMesh = ctx.geom.merge(BAYS.map(archRingFaces));
    }, () => {
    roofMesh = ctx.mesh(gableRoofFaces());
    gableMesh = ctx.mesh(gableEndFaces());
    const glowFaces = [];
    const eastWinZ = [31.05, 33.25];
    for (let i = 0; i < 2; i++) {
      const zc = eastWinZ[i];
      glowFaces.push(q([1, 0, 0], [-28.945, 0.67, zc - 0.37], [-28.945, 0.67, zc + 0.37], [-28.945, 1.71, zc + 0.37], [-28.945, 1.71, zc - 0.37]));
    }
    for (const x of BAYS) {
      if (x === -34) continue;
      glowFaces.push(q([0, 0, -1], [x - 0.36, -0.12, 29.89], [x + 0.36, -0.12, 29.89], [x + 0.36, 0.64, 29.89], [x - 0.36, 0.64, 29.89]));
    }
    const cabZ = [29.2, 30.4, 31.6, 32.8];
    for (let i = 0; i < 4; i++) {
      const z = cabZ[i];
      glowFaces.push(q([1, 0, 0], [-52.253, 0.14, z - 0.31], [-52.253, 0.14, z + 0.31], [-52.253, 1.66, z + 0.31], [-52.253, 1.66, z - 0.31]));
    }
    glowMesh = ctx.mesh(glowFaces);
    postboxMesh = ctx.mesh(postboxFaces(-30.0, 27.7).concat(postboxFaces(-45.6, 26.4)));
    perchMesh = ctx.mesh(swallowFaces(false));
    letterMesh = ctx.mesh(envelopeFaces(0.34, 0.24, 0.012));
    flyMesh = ctx.mesh(swallowFaces(true));
    }, () => {
    boardTex = ctx.paint(512, 384, paintAtlas);
    }, () => {
    crestTex = ctx.paint(256, 176, paintCrest);

    batchLetters = ctx.createDynamicBatch();
    batchFlames = ctx.createDynamicBatch();
    batchSpark = ctx.createDynamicBatch();

    letterSlots = [];
    for (let i = 0; i < 6; i++) {
      const z = 29.3 + (i % 4) * 1.15, y = 0.25 + Math.floor(i / 4) * 0.75;
      letterSlots.push({ z, y, ph: i * 1.3 });
      letterItems.push({ x: -52.24, y, z, w: 0.05, h: 0.16, d: 0.3, color: C.ivory });
    }
    const flamePos = [[-23.2, 2.14, 26.8], [-45.2, 2.14, 35.6], [-49, 2.18, 31.2]];
    for (let i = 0; i < 3; i++) {
      flameItems.push({ x: flamePos[i][0], y: flamePos[i][1], z: flamePos[i][2], w: 0.1, h: 0.14, d: 0.1, color: C.candle });
    }
    for (let i = 0; i < 12; i++) {
      sparkLife.push(0);
      sparkItems.push({ x: 0, y: -5, z: 0, w: 0.05, h: 0.05, d: 0.05, color: C.paper });
    }

    return {
      draws: [
        { mesh: archMesh, model: ident, color: M.rgb('#f3e3c2'), tex: null, glow: 0 },
        { mesh: archRingMesh, model: ident, color: M.rgb('#9a8f80'), tex: null, glow: 0 },
        { mesh: roofMesh, model: ident, color: M.rgb('#b5533c'), tex: null, glow: 0 },
        { mesh: gableMesh, model: ident, color: M.rgb('#f3e3c2'), tex: null, glow: 0 },
        { mesh: postboxMesh, model: ident, color: M.rgb(C.crimson), tex: null, glow: 0 },
        {
          mesh: ctx.geom.quad(),
          model: M.chain(M.translate(-39.06, 1.5, 32.2), M.rotY(-Math.PI / 2), M.scale(2.4, 1.6, 1)),
          color: null, tex: boardTex, glow: 0
        },
        {
          mesh: ctx.geom.quad(),
          model: M.chain(M.translate(-34, 2.25, 29.17), M.rotY(Math.PI), M.scale(1.2, 0.82, 1)),
          color: null, tex: crestTex, glow: 0
        }
      ],
      dynamic: [batchLetters, batchFlames, batchSpark]
    };
    }];
  }

  const FLIGHT = [[-34, 2.0, 27.5], [-38, 2.5, 28.6], [-43, 3.0, 29.6], [-48, 3.4, 30.9], [-52, 3.7, 32.2]];
  const smooth = (u) => u * u * (3 - 2 * u);

  function drawLive(ctx) {
    const M = ctx.mat;
    const t = ctx.time, dt = ctx.dt, night = ctx.night;
    const ident = M.translate(0, 0, 0);
    pulse = Math.max(0, pulse - dt * 0.8);
    const wg = night > 0.08 ? smooth(Math.min(1, (night - 0.08) / 0.5)) : 0;

    for (let i = 0; i < letterSlots.length; i++) {
      const s = letterSlots[i], it = letterItems[i];
      it.z = s.z + Math.sin(t * 0.6 + s.ph) * 0.32;
      it.y = s.y + Math.sin(t * 1.2 + s.ph) * 0.01;
    }
    ctx.updateDynamicBatch(batchLetters, letterItems);
    ctx.drawBatch(batchLetters, ident, night * 0.45);

    for (let i = 0; i < flameItems.length; i++) {
      const it = flameItems[i];
      it.y = (i === 2 ? 2.18 : 2.14) + Math.sin(t * 7 + i * 2.4) * 0.012;
      it.color = (Math.sin(t * 5.3 + i * 1.7) > 0.4) ? C.lantern : C.candle;
    }
    ctx.updateDynamicBatch(batchFlames, flameItems);
    ctx.drawBatch(batchFlames, ident, 0.25 + 0.75 * night);

    if (wg > 0.004) {
      const flicker = 0.9 + 0.06 * Math.sin(t * 2.6) + 0.04 * Math.sin(t * 6.9 + 1.2);
      ctx.draw(glowMesh, ident, M.rgb(C.amber), null, Math.min(1, wg * flicker));
    }

    const tilt = Math.sin(t * 0.8) * 0.1 * Math.max(0, Math.sin(t * 0.21));
    ctx.draw(perchMesh,
      M.chain(M.translate(-36.8, 2.5, 27.6), M.rotY(0.5 + Math.sin(t * 0.4) * 0.2), M.rotZ(tilt)),
      M.rgb(C.copper), null, night * 0.15);

    let sparkActive = false;
    if (letter) {
      letter.t += dt;
      const lt = letter.t;
      let px = -34, py = -0.2, pz = 27.5, mesh = letterMesh, sc = 1, rotY = t * 0.8, bank = 0;
      if (lt < 1.1) {
        const u = smooth(lt / 1.1);
        py = -0.2 + u * 2.2;
        sc = 0.7 + u * 0.3;
      } else if (lt < 1.4) {
        py = 2.0;
        sc = 1 + Math.sin((lt - 1.1) / 0.3 * Math.PI) * 0.25;
        if (lt >= 1.25) mesh = flyMesh;
        if (!stamped) {
          stamped = true;
          if (!ctx.hasStamp('postal-arcade')) ctx.stamp('postal-arcade');
          ctx.audio.chime([523.25, 659.25, 783.99], { type: 'celesta', spread: 0.18 });
        }
      } else if (lt < 4.6) {
        mesh = flyMesh;
        const u = Math.min(1, (lt - 1.4) / 3.2) * 4;
        const seg = Math.min(3, Math.floor(u)), lu = smooth(u - seg);
        const A = FLIGHT[seg], B = FLIGHT[seg + 1];
        px = A[0] + (B[0] - A[0]) * lu;
        py = A[1] + (B[1] - A[1]) * lu + Math.sin(lt * 3.1) * 0.08;
        pz = A[2] + (B[2] - A[2]) * lu;
        rotY = Math.atan2(-(B[0] - A[0]), -(B[2] - A[2]));
        bank = Math.sin(lt * 6) * 0.15;
        const si = Math.floor(lt * 18) % 12;
        sparkLife[si] = 1;
        sparkItems[si].x = px + Math.sin(si * 7.3) * 0.16;
        sparkItems[si].y = py + Math.cos(si * 5.1) * 0.12;
        sparkItems[si].z = pz + Math.sin(si * 3.7) * 0.16;
      } else {
        letter = null;
      }
      if (letter) {
        ctx.draw(mesh,
          M.chain(M.translate(px, py, pz), M.rotY(rotY), M.rotZ(bank), M.scale(sc, sc, sc)),
          M.rgb(C.ivory), null, 0.3);
      }
    }
    for (let i = 0; i < 12; i++) {
      if (sparkLife[i] > 0) {
        sparkLife[i] = Math.max(0, sparkLife[i] - dt * 1.3);
        const s = 0.07 * sparkLife[i];
        sparkItems[i].w = s; sparkItems[i].h = s; sparkItems[i].d = s;
        sparkItems[i].y += dt * 0.25;
        if (sparkLife[i] > 0) sparkActive = true;
      } else {
        sparkItems[i].w = 0; sparkItems[i].h = 0; sparkItems[i].d = 0;
      }
    }
    if (sparkActive) {
      ctx.updateDynamicBatch(batchSpark, sparkItems);
      ctx.drawBatch(batchSpark, ident, 0.9);
    }

    ctx.addLight(-49, GY + 0.05, 31, 3.2, 2.4, C.lantern, 0.38 * night);
    ctx.addLight(-34, GY + 0.05, 28.4, 3.0, 1.8, C.candle, 0.3 * night + pulse * 0.25);
    ctx.addLight(-45.2, GY + 0.05, 35.6, 2.2, 2.2, C.lantern, 0.3 * night);
  }


  houseTownZones.registerZone({
    id: 'postal-arcade',
    title: { en: 'Postal Arcade', zh: '燕归邮廊' },
    bounds: BOUNDS,
    staticItems,
    buildMeshes,
    warmSteps,
    drawLive,
    blocks(x, z, radius) {
      if (x < BOUNDS.x0 - radius || x > BOUNDS.x1 + radius || z < BOUNDS.z0 - radius || z > BOUNDS.z1 + radius) return false;
      for (let i = 0; i < BLOCK_RECTS.length; i++) {
        const r = BLOCK_RECTS[i];
        const cx = Math.max(r[0], Math.min(x, r[1]));
        const cz = Math.max(r[2], Math.min(z, r[3]));
        const dx = x - cx, dz = z - cz;
        if (dx * dx + dz * dz < radius * radius) return true;
      }
      for (let i = 0; i < BLOCK_DISCS.length; i++) {
        const d = BLOCK_DISCS[i];
        const dx = x - d[0], dz = z - d[1], rr = radius + d[2];
        if (dx * dx + dz * dz < rr * rr) return true;
      }
      return false;
    },
    elevation(x, z) {
      if (x >= BOUNDS.x0 && x <= BOUNDS.x1 && z >= BOUNDS.z0 && z <= BOUNDS.z1) return GY;
      return null;
    },
    action: {
      at: [-34, 27.5],
      range: 2.2,
      label: { en: 'Send a sunset letter', zh: '寄出一封晚霞信' },
      run(ctx) {
        if (letter) return;
        stamped = false;
        if (ctx.reducedMotion) {
          pulse = 1;
          if (!ctx.hasStamp('postal-arcade')) ctx.stamp('postal-arcade');
          ctx.audio.chime([523.25, 659.25, 783.99], { type: 'celesta', spread: 0.18 });
          return;
        }
        letter = { t: 0 };
        ctx.audio.chime([196], { type: 'wood', gain: 0.3 });
      }
    }
  });
})();
