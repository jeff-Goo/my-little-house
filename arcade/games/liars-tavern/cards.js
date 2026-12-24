/* Tactile tarot playing cards: one painted atlas, your fan, the face-down pile and the reveal. */
(() => {
  'use strict';
  const W = 0.166, H = 0.249, CELL_W = 512, CELL_H = 768;
  const TEX_W = 384, TEX_H = 544;                  // what each card really gets in memory
  const ORDER = ['Q', 'K', 'A', 'JOKER', 'BACK'];
  const FACES = Object.freeze({
    Q: { glyph: 'Q', name: '皇 后', ink: '#8f1f36', paper: '#f6e7c8', gem: '#c9364f' },
    K: { glyph: 'K', name: '国 王', ink: '#14573f', paper: '#f1e8c6', gem: '#1f8a63' },
    A: { glyph: 'A', name: '尖 牌', ink: '#3b2a16', paper: '#f8f0da', gem: '#c49a3c' },
    JOKER: { glyph: '★', name: '小 丑', ink: '#55278a', paper: '#f0e2ee', gem: '#8a4fd0' },
  });
  const RANK_NAMES = Object.freeze({ Q: 'Q 皇后', K: 'K 国王', A: 'A 尖牌', JOKER: '★ 小丑' });

  // Everything gilded is painted twice: in gold on the card, and white on the finish mask (the specular
  // map), so only the foil catches the candlelight.
  const PAPER_FINISH = 'rgb(20,20,20)', FOIL_FINISH = 'rgb(255,255,255)';
  function gold(c) {
    const g = c.createLinearGradient(-CELL_W / 2, -CELL_H / 2, CELL_W, CELL_H);
    ['#8a641f', '#f6dc8e', '#a67b2a', '#ffeaa6', '#9a7024', '#f3d27a', '#85601c'].forEach((tone, i) => g.addColorStop(i / 6, tone));
    return g;
  }
  function gild(c, m, draw) {
    for (const [ctx, paint] of [[c, gold(c)], [m, FOIL_FINISH]]) {
      ctx.save();
      ctx.fillStyle = ctx.strokeStyle = paint;
      ctx.lineJoin = ctx.lineCap = 'round';
      draw(ctx);
      ctx.restore();
    }
  }
  const trace = (g, points) => {
    g.beginPath();
    points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
  };
  const disc = (g, x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
  const ring = (g, x, y, r, width) => { g.lineWidth = width; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke(); };
  // A jewel set in gold, with a glint.
  function jewel(c, m, x, y, r, tone) {
    gild(c, m, g => disc(g, x, y, r + 5));
    const g = c.createRadialGradient(x - r / 3, y - r / 3, 1, x, y, r);
    g.addColorStop(0, '#fff6ea'); g.addColorStop(0.28, tone); g.addColorStop(1, '#2a0a12');
    c.fillStyle = g; disc(c, x, y, r);
  }
  // A scroll: two opposed curls, the building block of the filigree.
  function scroll(g, x, y, sx, sy, size) {
    g.save();
    g.translate(x, y);
    g.scale(sx * size, sy * size);
    g.lineWidth = 0.09;
    g.beginPath();
    g.moveTo(0, 1); g.bezierCurveTo(0, 0.35, 0.35, 0, 1, 0);
    g.stroke();
    for (const [cx, cy, start] of [[0.78, 0.2, -1.6], [0.2, 0.78, 3.1]]) {
      g.beginPath(); g.arc(cx, cy, 0.19, start, start + 4.6); g.stroke();
    }
    disc(g, 0.34, 0.34, 0.09);
    g.restore();
  }

  function crown(c, m, y, w, f) {
    gild(c, m, g => {
      trace(g, [[-w, y], [-w * 1.14, y - 96], [-w * 0.58, y - 44], [-w * 0.34, y - 126], [0, y - 54], [w * 0.34, y - 126],
        [w * 0.58, y - 44], [w * 1.14, y - 96], [w, y]]);
      g.fill();
      g.fillRect(-w * 1.02, y + 6, w * 2.04, 30);
      for (const [px, py] of [[-w * 1.14, y - 108], [-w * 0.34, y - 140], [w * 0.34, y - 140], [w * 1.14, y - 108]]) disc(g, px, py, 14);
    });
    c.strokeStyle = 'rgba(70,40,6,0.75)'; c.lineWidth = 3;
    c.strokeRect(-w * 1.02, y + 6, w * 2.04, 30);
    for (const px of [-w * 0.62, 0, w * 0.62]) jewel(c, m, px, y + 21, 9, f.gem);
    jewel(c, m, 0, y - 30, 15, f.gem);
  }

  function emblem(c, m, rank, x, y, f) {
    for (const ctx of [c, m]) { ctx.save(); ctx.translate(x, y); }
    // Sunburst and medallion behind every crest.
    gild(c, m, g => {
      for (let i = 0; i < 36; i++) {
        const a = i / 36 * Math.PI * 2, r = i % 2 ? 150 : 138;
        g.lineWidth = i % 2 ? 2 : 4;
        g.beginPath(); g.moveTo(Math.cos(a) * 126, Math.sin(a) * 126); g.lineTo(Math.cos(a) * r, Math.sin(a) * r); g.stroke();
      }
      ring(g, 0, 0, 122, 8);
      ring(g, 0, 0, 108, 2);
    });
    const field = c.createRadialGradient(-30, -40, 10, 0, 0, 120);
    field.addColorStop(0, f.gem); field.addColorStop(1, f.ink);
    c.fillStyle = field; disc(c, 0, 0, 104);
    m.fillStyle = PAPER_FINISH; disc(m, 0, 0, 104);

    if (rank === 'Q') {
      crown(c, m, 18, 66, f);
      gild(c, m, g => {                                          // a rose stem of pearls beneath
        for (let i = -3; i <= 3; i++) disc(g, i * 22, 72 - i * i * 2.6, 6.5);
        scroll(g, -62, 62, 1, -1, 34); scroll(g, 62, 62, -1, -1, 34);
      });
    } else if (rank === 'K') {
      gild(c, m, g => {                                          // crossed sceptres under the crown
        g.lineWidth = 11;
        for (const s of [-1, 1]) {
          g.beginPath(); g.moveTo(s * 68, 82); g.lineTo(-s * 52, -30); g.stroke();
          disc(g, s * 72, 86, 12); disc(g, -s * 56, -34, 9);
        }
      });
      crown(c, m, -4, 58, f);
      jewel(c, m, 0, 62, 14, '#f4efe0');
    } else if (rank === 'A') {
      gild(c, m, g => {
        g.beginPath(); g.moveTo(0, -88);
        g.bezierCurveTo(22, -52, 82, -26, 82, 20); g.bezierCurveTo(82, 62, 32, 68, 10, 36);
        g.lineTo(26, 86); g.lineTo(-26, 86); g.lineTo(-10, 36);
        g.bezierCurveTo(-32, 68, -82, 62, -82, 20); g.bezierCurveTo(-82, -26, -22, -52, 0, -88);
        g.fill();
      });
      c.strokeStyle = f.ink; c.lineWidth = 4;
      c.beginPath(); c.moveTo(0, -58); c.bezierCurveTo(14, -34, 56, -14, 56, 18); c.stroke();
      c.beginPath(); c.moveTo(0, -58); c.bezierCurveTo(-14, -34, -56, -14, -56, 18); c.stroke();
      jewel(c, m, 0, 8, 19, f.gem);
    } else {
      for (const [tip, tone] of [[[-92, -26], '#c9364f'], [[0, -100], '#1f8a63'], [[92, -26], '#c9364f']]) {
        c.fillStyle = tone;
        trace(c, [[-46, 34], tip, [46, 34]]); c.fill();
        gild(c, m, g => { g.lineWidth = 5; trace(g, [[-46, 34], tip, [46, 34]]); g.stroke(); disc(g, tip[0], tip[1], 15); });
      }
      gild(c, m, g => {
        g.fillRect(-66, 34, 132, 24);
        for (let i = -3; i <= 3; i++) { trace(g, [[i * 22 - 11, 58], [i * 22, 86], [i * 22 + 11, 58]]); g.fill(); }
      });
      for (const px of [-34, 0, 34]) jewel(c, m, px, 46, 6, f.gem);
    }
    for (const ctx of [c, m]) ctx.restore();
  }

  // One small linen tile, shared by every card.
  let linen = null;
  function grain() {
    if (linen) return linen;
    linen = document.createElement('canvas');
    linen.width = linen.height = 64;
    const c = linen.getContext('2d');
    let seed = 977;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 2; i < 64; i += 4) {
      c.fillStyle = i % 8 === 2 ? 'rgba(255,252,235,0.22)' : 'rgba(120,82,36,0.10)';
      c.fillRect(0, i, 64, 1); c.fillRect(i, 0, 1, 64);
    }
    for (let i = 0; i < 70; i++) {
      c.fillStyle = rnd() > 0.5 ? 'rgba(255,252,235,0.25)' : 'rgba(96,60,20,0.12)';
      c.fillRect(rnd() * 56, rnd() * 62, 3 + rnd() * 6, 1);
    }
    return linen;
  }
  // Weave and browned edges.
  function weave(c, w, h, strength = 1) {
    c.save();
    c.globalAlpha = strength;
    c.fillStyle = c.createPattern(grain(), 'repeat');
    c.fillRect(0, 0, w, h);
    c.restore();
    const edge = c.createRadialGradient(w / 2, h / 2, 130, w / 2, h / 2, h * 0.66);
    edge.addColorStop(0, 'rgba(255,255,255,0.14)'); edge.addColorStop(0.62, 'rgba(120,76,24,0.06)'); edge.addColorStop(1, 'rgba(74,40,8,0.55)');
    c.fillStyle = edge; c.fillRect(0, 0, w, h);
  }

  // The beveled outer edge, then two Victorian frames with filigree in the corners.
  function frame(c, m, w, h) {
    gild(c, m, g => { g.lineWidth = 12; g.strokeRect(6, 6, w - 12, h - 12); });
    c.strokeStyle = 'rgba(255,250,225,0.9)'; c.lineWidth = 2; c.strokeRect(2, 2, w - 4, h - 4);
    c.strokeStyle = 'rgba(50,28,4,0.55)'; c.strokeRect(13, 13, w - 26, h - 26);
    gild(c, m, g => {
      for (const [inset, width] of [[24, 7], [36, 2], [44, 1.5]]) { g.lineWidth = width; g.strokeRect(inset, inset, w - inset * 2, h - inset * 2); }
      for (const [x, y, sx, sy] of [[46, 46, 1, 1], [w - 46, 46, -1, 1], [46, h - 46, 1, -1], [w - 46, h - 46, -1, -1]])
        scroll(g, x, y, sx, sy, 44);
      for (const y of [30, h - 30]) { trace(g, [[w / 2 - 34, y], [w / 2, y - 10], [w / 2 + 34, y], [w / 2, y + 10]]); g.fill(); }
      for (const x of [30, w - 30]) { trace(g, [[x, h / 2 - 34], [x - 10, h / 2], [x, h / 2 + 34], [x + 10, h / 2]]); g.fill(); }
    });
  }

  function paintFace(c, m, rank) {
    const f = FACES[rank], w = CELL_W, h = CELL_H;
    c.fillStyle = f.paper; c.fillRect(0, 0, w, h);
    m.fillStyle = PAPER_FINISH; m.fillRect(0, 0, w, h);
    weave(c, w, h);
    frame(c, m, w, h);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    // Corner indices and their pips stay in their own corners, clear of the name plate.
    for (const flip of [0, 1]) {
      for (const ctx of [c, m]) { ctx.save(); if (flip) { ctx.translate(w, h); ctx.rotate(Math.PI); } }
      c.font = 'bold 104px Georgia, serif';
      c.fillStyle = 'rgba(255,250,225,0.9)'; c.fillText(f.glyph, 101, 119);
      c.fillStyle = f.ink; c.fillText(f.glyph, 98, 115);
      gild(c, m, g => { trace(g, [[98, 174], [111, 190], [98, 206], [85, 190]]); g.fill(); });
      c.fillStyle = f.gem; trace(c, [[98, 182], [104, 190], [98, 198], [92, 190]]); c.fill();
      for (const ctx of [c, m]) ctx.restore();
    }
    emblem(c, m, rank, w / 2, h / 2 - 40, f);
    gild(c, m, g => {
      g.lineWidth = 3;
      for (const y of [h - 208, h - 136]) { g.beginPath(); g.moveTo(w / 2 - 88, y); g.lineTo(w / 2 + 88, y); g.stroke(); }
      for (const s of [-1, 1]) disc(g, w / 2 + s * 98, h - 172, 6);
    });
    c.font = 'bold 50px "Songti SC", serif';
    c.fillStyle = 'rgba(255,250,225,0.9)'; c.fillText(f.name, w / 2 + 2, h - 169);
    c.fillStyle = f.ink; c.fillText(f.name, w / 2, h - 171);
  }

  function paintBack(c, m) {
    const w = CELL_W, h = CELL_H;
    c.fillStyle = '#54121f'; c.fillRect(0, 0, w, h);
    m.fillStyle = PAPER_FINISH; m.fillRect(0, 0, w, h);
    weave(c, w, h, 0.4);
    c.strokeStyle = 'rgba(226,186,94,0.3)'; c.lineWidth = 2;
    c.save(); c.beginPath(); c.rect(48, 48, w - 96, h - 96); c.clip();
    for (let i = -h; i < w + h; i += 40) {
      c.beginPath(); c.moveTo(i, 0); c.lineTo(i + h, h); c.stroke();
      c.beginPath(); c.moveTo(i, h); c.lineTo(i + h, 0); c.stroke();
    }
    c.restore();
    frame(c, m, w, h);
    for (const ctx of [c, m]) { ctx.save(); ctx.translate(w / 2, h / 2); }
    c.fillStyle = '#3f0c17'; disc(c, 0, 0, 158);
    m.fillStyle = PAPER_FINISH; disc(m, 0, 0, 158);
    gild(c, m, g => {
      ring(g, 0, 0, 158, 10); ring(g, 0, 0, 140, 3); ring(g, 0, 0, 62, 6);
      for (let i = 0; i < 16; i++) {
        g.save(); g.rotate(i * Math.PI / 8);
        const long = i % 2 === 0;
        trace(g, [[0, long ? -134 : -116], [long ? 17 : 9, -88], [0, -68], [long ? -17 : -9, -88]]);
        g.fill();
        disc(g, 0, -150, 4);
        g.restore();
      }
      for (const s of [-1, 1]) {
        scroll(g, -72, s * 250, 1, s, 62); scroll(g, 72, s * 250, -1, s, 62);
        trace(g, [[0, s * 178], [16, s * 208], [0, s * 248], [-16, s * 208]]); g.fill();
      }
    });
    jewel(c, m, 0, 0, 26, '#c9364f');
    for (const ctx of [c, m]) ctx.restore();
  }

  function create(stage, { audio, onPick } = {}) {
    const { kit, scene, camera, TABLE_Y } = stage;
    const { THREE, tween, lerp } = kit;
    // The finish mask is half size: it only has to say where the foil is.
    const mask = document.createElement('canvas');
    mask.width = TEX_W * ORDER.length / 2;
    mask.height = TEX_H / 2;
    const finish = mask.getContext('2d');
    finish.scale(TEX_W / CELL_W / 2, TEX_H / CELL_H / 2);
    const atlas = kit.canvasTexture(TEX_W * ORDER.length, TEX_H, c => {
      c.scale(TEX_W / CELL_W, TEX_H / CELL_H);                 // the design is drawn at CELL_W x CELL_H
      ORDER.forEach((key, i) => {
        for (const ctx of [c, finish]) {
          ctx.save(); ctx.translate(i * CELL_W, 0); ctx.beginPath(); ctx.rect(0, 0, CELL_W, CELL_H); ctx.clip();
        }
        if (key === 'BACK') paintBack(c, finish); else paintFace(c, finish, key);
        c.restore();
        finish.restore();
      });
    });
    const foil = new THREE.CanvasTexture(mask);
    foil.anisotropy = 4;
    const material = () => new THREE.MeshPhongMaterial({ map: atlas, emissiveMap: atlas, emissive: 0xffffff,
      emissiveIntensity: 0.22, specularMap: foil, specular: 0xffde88, shininess: 68 });
    const shared = material();

    // A thin card: the front (+z) shows `rank`, the back shows the filigree. One draw call.
    function geometry(rank) {
      const cell = key => ORDER.indexOf(key) / ORDER.length, span = 1 / ORDER.length;
      const make = (key, flip) => {
        const g = new THREE.PlaneGeometry(W, H).toNonIndexed();
        const uv = g.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setX(i, cell(key) + uv.getX(i) * span);
        if (flip) g.rotateY(Math.PI);
        g.translate(0, 0, flip ? -0.0017 : 0.0017);
        return g;
      };
      // Gilded sides: thin strips that sample the back's gold border.
      const side = (width, height, x, y, rx, ry) => {
        const g = new THREE.PlaneGeometry(width, height).toNonIndexed(), uv = g.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, cell('BACK') + 6 / CELL_W * span, 0.5);
        g.rotateX(rx); g.rotateY(ry); g.translate(x, y, 0);
        return g;
      };
      const quarter = Math.PI / 2;
      const parts = [make(rank === 'BACK' ? 'BACK' : rank, false), make('BACK', true),
        side(W, 0.0034, 0, H / 2, -quarter, 0), side(W, 0.0034, 0, -H / 2, quarter, 0),
        side(0.0034, H, W / 2, 0, 0, quarter), side(0.0034, H, -W / 2, 0, 0, -quarter)];
      const merged = new THREE.BufferGeometry();
      for (const name of ['position', 'normal', 'uv']) {
        const size = parts[0].attributes[name].itemSize, out = new Float32Array(parts.length * 6 * size);
        parts.forEach((p, i) => out.set(p.attributes[name].array, i * 6 * size));
        merged.setAttribute(name, new THREE.BufferAttribute(out, size));
      }
      parts.forEach(p => p.dispose());
      return merged;
    }
    const geometries = Object.fromEntries(ORDER.map(k => [k, geometry(k)]));
    const rim = new THREE.PlaneGeometry(W * 1.09, H * 1.065);
    const rimMaterial = new THREE.MeshBasicMaterial({ color: kit.col('#ffd36a'), toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });

    let fan = [], departing = [], selected = new Set(), hovered = null, interactive = false, aside = false;
    const pile = new THREE.InstancedMesh(geometries.BACK, shared, 24);
    pile.count = 0;
    pile.receiveShadow = true;
    pile.frustumCulled = false;
    scene.add(pile);
    const spots = [];                 // where each pile card lies
    let flying = [], revealed = [], generation = 0;
    const dummy = new THREE.Object3D();
    const flat = yaw => new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, yaw, 'XYZ'));

    function writePile() {
      spots.forEach((s, i) => {
        dummy.position.set(s.x, s.y, s.z);
        dummy.quaternion.copy(flat(s.yaw));
        dummy.updateMatrix();
        pile.setMatrixAt(i, dummy.matrix);
      });
      pile.count = spots.length;
      pile.instanceMatrix.needsUpdate = true;
    }

    // Where the i-th of n cards sits in your hand, anchored to the screen so it always fits.
    const base = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
    const held = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), up: new THREE.Vector3(), out: new THREE.Vector3() };
    const right = new THREE.Vector3(), spin = new THREE.Quaternion(), tip = new THREE.Quaternion();
    const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
    tip.setFromAxisAngle(X, -6 * Math.PI / 180);
    function slot(i, n) {
      // While the pile is turned up your hand drops out of the way.
      const portrait = stage.view.portrait;
      const far = Math.max(0, Math.min(1, (Math.abs(stage.view.yaw) - 0.49) / 0.45));
      stage.anchor(0, (portrait ? -0.38 : -0.62) - (aside ? 0.24 : 0) - far * 0.15, 0.96, base);
      const k = i - (n - 1) / 2, angle = -k * 9 * Math.PI / 180;
      right.set(1, 0, 0).applyQuaternion(base.quaternion);
      held.up.set(0, 1, 0).applyQuaternion(base.quaternion);
      held.out.set(0, 0, 1).applyQuaternion(base.quaternion);
      held.position.copy(base.position).addScaledVector(right, k * (portrait ? 0.078 : 0.118))
        .addScaledVector(held.up, -(k * k) * 0.009).addScaledVector(held.out, i * 0.0085);
      held.quaternion.copy(base.quaternion).multiply(spin.setFromAxisAngle(Z, angle));
      return held;
    }

    function setHand(cards) {
      const keep = new Map(fan.map(c => [c.id, c]));
      const next = cards.map(card => {
        const old = keep.get(card.id);
        keep.delete(card.id);
        if (old && old.rank === card.rank) return old;
        if (old) scene.remove(old.mesh);
        const mesh = new THREE.Mesh(geometries[card.rank] || geometries.BACK, shared);
        mesh.renderOrder = 2;
        const home = stage.anchor(0, -1.5, 1);
        mesh.position.copy(home.position);
        mesh.quaternion.copy(home.quaternion);
        scene.add(mesh);
        return { id: card.id, rank: card.rank, mesh, lift: 0, born: 0 };
      });
      for (const gone of keep.values()) departing.push(gone);
      const changed = next.length !== fan.length || next.some((c, i) => c !== fan[i]);
      fan = next;
      if (changed) {
        selected = new Set([...selected].filter(id => fan.some(c => c.id === id)));
        hovered = null;
        onPick?.();
      }
    }

    function choose(card) {
      if (!interactive || !card) return false;
      if (selected.has(card.id)) selected.delete(card.id);
      else if (selected.size < 3) selected.add(card.id);
      else return false;
      audio?.play('card-fan');
      onPick?.();
      return true;
    }
    const ray = new THREE.Raycaster();
    function pick(ndc) {
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObjects(fan.map(c => c.mesh), false)[0];
      return hit ? fan.find(c => c.mesh === hit.object) : null;
    }

    function drop(mesh) {
      scene.remove(mesh);
      if (mesh.userData.own) mesh.material.dispose();
    }

    // Cards arc from the actor's hands to the middle of the felt.
    function playTo(local, count, from) {
      const mine = local === 0 ? departing.splice(0) : [];
      const gen = generation;
      if (count > 1) audio?.play('card-shove');
      for (let i = 0; i < count; i++) {
        const source = mine[i];
        const mesh = source ? source.mesh : new THREE.Mesh(geometries.BACK, shared);
        if (source) mesh.geometry = geometries.BACK;
        else { mesh.position.copy(from); mesh.quaternion.copy(flat(0)); scene.add(mesh); }
        flying.push(mesh);
        const n = spots.length + flying.length - 1;
        const spot = { x: (Math.random() - 0.5) * 0.2 + (i - (count - 1) / 2) * 0.11, z: 0.04 + (Math.random() - 0.5) * 0.16,
          y: TABLE_Y + 0.006 + n * 0.0026, yaw: (Math.random() - 0.5) * 1.3 };
        const a = mesh.position.clone(), qa = mesh.quaternion.clone(), qb = flat(spot.yaw), b = new THREE.Vector3(spot.x, spot.y, spot.z);
        tween(stage.isStill() ? 0.15 : 0.48, k => {
          mesh.position.lerpVectors(a, b, k);
          mesh.position.y += Math.sin(Math.PI * k) * 0.35;
          mesh.quaternion.slerpQuaternions(qa, qb, k);
        }, { delay: i * 0.07, done: () => {
          if (gen !== generation) return;
          scene.remove(mesh);
          flying = flying.filter(m => m !== mesh);
          spots.push(spot);
          writePile();
          if (i === count - 1) audio?.play('card-place');
        } });
      }
      for (const extra of mine.slice(count)) drop(extra.mesh);
    }

    // Spread the last play, then turn the cards up one by one, holding before the last.
    function reveal(cards, lied, onVerdict) {
      const gen = generation, n = cards.length, still = stage.isStill();
      flying.forEach(drop);
      flying = [];
      const from = spots.splice(Math.max(0, spots.length - n), n);
      writePile();
      const colour = kit.col(lied ? '#ff2a1c' : '#ffc22e');
      const meshes = cards.map((card, i) => {
        const mesh = new THREE.Mesh(geometries[card.rank] || geometries.BACK, material());
        mesh.userData.own = true;
        const s = from[i] || { x: 0, y: TABLE_Y + 0.02, z: 0, yaw: 0 };
        mesh.position.set(s.x, s.y, s.z);
        mesh.quaternion.copy(flat(s.yaw));
        scene.add(mesh);
        revealed.push(mesh);
        const a = mesh.position.clone(), qa = mesh.quaternion.clone();
        const gap = stage.view.portrait ? 0.2 : 0.235;
        const b = new THREE.Vector3((i - (n - 1) / 2) * gap, TABLE_Y + 0.2, 0.22);
        tween(0.35, k => {
          mesh.position.lerpVectors(a, b, k);
          mesh.quaternion.slerpQuaternions(qa, flat(0), k);
          mesh.scale.setScalar(1 + k * 0.3);
        }, { delay: 0.1 });
        return mesh;
      });
      meshes.forEach((mesh, i) => {
        const last = i === n - 1 && n > 1;
        const delay = 0.5 + i * 0.32 + (last ? 0.6 : 0);
        // Face down -> face up: roll about the card's long axis, tipping toward the camera.
        const face = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.72, 0, 0));
        kit.after(delay, () => {
          if (gen !== generation) return;
          audio?.play('card-slide');
          const qa = flat(0), y = mesh.position.y;
          tween(still ? 0.15 : 0.3, (k, raw) => {
            mesh.quaternion.slerpQuaternions(qa, face, k);
            mesh.position.y = y + Math.sin(Math.PI * raw) * 0.09 + k * 0.03;
          }, { done: () => {
            if (gen !== generation) return;
            if (i !== n - 1) return;
            audio?.play('chip-clink');
            meshes.forEach(m => tween(0.3, k => { m.material.emissive.copy(colour); m.material.emissiveIntensity = k * 0.3; }));
            onVerdict?.();
          } });
        });
      });
    }

    // After the verdict the turned cards settle flat, leaving the felt clear for the revolver.
    function lay() {
      revealed.forEach((mesh, i) => {
        const a = mesh.position.clone(), qa = mesh.quaternion.clone(), s = mesh.scale.x;
        const b = new THREE.Vector3((i - (revealed.length - 1) / 2) * 0.18, TABLE_Y + 0.02 + i * 0.001, 0.26);
        const qb = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
        tween(0.45, k => {
          mesh.position.lerpVectors(a, b, k);
          mesh.quaternion.slerpQuaternions(qa, qb, k);
          mesh.scale.setScalar(s + (0.95 - s) * k);
        });
      });
    }

    // Each round's target rank rises over the table, turns once, and flies up to the plaque.
    const showMaterial = material();
    showMaterial.emissiveIntensity = 0.42;
    let display = null;
    function unshow() {
      if (!display) return;
      kit.cancel(display.job);
      scene.remove(display.mesh, display.aura);
      display.aura.material.dispose();
      display = null;
    }
    function showcase(rank) {
      unshow();
      const still = stage.isStill();
      const mesh = new THREE.Mesh(geometries[rank] || geometries.BACK, showMaterial);
      const aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: stage.soft, color: kit.col('#ffc457'), transparent: true,
        opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      mesh.rotation.order = 'YXZ';
      scene.add(mesh, aura);
      const low = new THREE.Vector3(0, TABLE_Y + 0.25, 0.05), high = new THREE.Vector3(0, 1.4, 0.1), away = new THREE.Vector3();
      const RISE = 0.4, SPIN = still ? 1.2 : 2, HOLD = 0.3, SWEEP = 0.42, total = RISE + SPIN + HOLD + SWEEP;
      const size = stage.view.portrait ? 2.1 : 2.5;
      audio?.play('card-slide');
      display = { mesh, aura, rank };
      display.job = tween(total, (_, k) => {
        const t = k * total, rise = still ? 1 : kit.easeOut(Math.min(1, t / RISE));
        const turning = still ? 0 : Math.max(0, Math.min(1, (t - RISE) / SPIN));
        const leave = kit.easeInOut(Math.max(0, (t - RISE - SPIN - HOLD) / SWEEP));
        mesh.position.lerpVectors(low, high, rise);
        if (leave > 0) mesh.position.lerp(stage.anchor(0, 0.9, 1.35, base).position, leave);
        // Mostly even, easing only at the ends, so both faces read.
        mesh.rotation.set(-0.14, Math.PI * 2 * (turning * 0.7 + kit.easeInOut(turning) * 0.3), 0);
        mesh.scale.setScalar(size * (0.35 + 0.65 * rise) * (1 - leave * 0.86));
        aura.position.copy(mesh.position);
        aura.position.z -= 0.08;
        aura.scale.setScalar(size * 0.52 * (1 - leave * 0.8) * (1 + Math.sin(t * 7) * 0.05));
        aura.material.opacity = 0.5 * rise * (1 - leave);
      }, { ease: k => k, done: unshow });
    }

    function clearPile() {
      generation++;
      unshow();
      flying.forEach(drop);
      revealed.forEach(drop);
      departing.forEach(c => drop(c.mesh));
      flying = [];
      revealed = [];
      departing = [];
      spots.length = 0;
      writePile();
    }

    const rims = new THREE.InstancedMesh(rim, rimMaterial, 3);
    rims.count = 0;
    rims.frustumCulled = false;
    scene.add(rims);

    function update(dt) {
      let marks = 0;
      const ease = Math.min(1, dt * 14);
      for (let i = 0; i < fan.length; i++) {
        const card = fan[i];
        const s = slot(i, fan.length), chosen = selected.has(card.id), over = hovered === card && interactive;
        const lift = chosen ? 0.068 : over ? 0.036 : 0;
        const target = s.position.addScaledVector(s.up, lift);
        card.born += dt;
        const delay = i * 0.09;
        if (card.born < delay) continue;
        card.mesh.position.sub(stage.view.seat).applyQuaternion(stage.turn).add(stage.view.seat);
        card.mesh.quaternion.premultiply(stage.turn);
        card.mesh.position.lerp(target, card.born < delay + 0.5 ? Math.min(1, dt * 9) : ease);
        card.mesh.quaternion.slerp(s.quaternion, ease);
        if (chosen && marks < 3) {
          dummy.quaternion.copy(card.mesh.quaternion);
          dummy.position.copy(card.mesh.position).addScaledVector(s.out, -0.0028);
          dummy.updateMatrix();
          rims.setMatrixAt(marks++, dummy.matrix);
        }
      }
      rims.count = marks;
      rims.instanceMatrix.needsUpdate = true;
    }

    return {
      setHand, playTo, reveal, lay, clearPile, update, showcase,
      showcasing: () => display?.rank ?? null,
      // Departed cards nobody claimed (a resync, a new deal) are simply removed.
      sweep() { departing.forEach(c => drop(c.mesh)); departing = []; },
      pileCount: () => spots.length + flying.length,
      fillPile(count) {
        while (spots.length < count) spots.push({ x: (Math.random() - 0.5) * 0.24, z: (Math.random() - 0.5) * 0.18,
          y: TABLE_Y + 0.006 + spots.length * 0.0026, yaw: (Math.random() - 0.5) * 1.3 });
        writePile();
      },
      setAside(v) { aside = !!v; },
      setInteractive(v) { interactive = !!v; if (!v) { selected.clear(); hovered = null; } },
      hover(ndc) {
        const card = ndc && interactive ? pick(ndc) : null;
        if (card !== hovered) { hovered = card; if (card) audio?.play('card-slide'); }
        return !!card;
      },
      click: ndc => choose(pick(ndc)),
      isInteractive: () => interactive,
      toggle: index => choose(fan[index]),
      selected: () => fan.filter(c => selected.has(c.id)).map(c => c.id),
      clearSelection() { selected.clear(); onPick?.(); },
    };
  }

  globalThis.TavernCards = Object.freeze({ create, FACES, RANK_NAMES });
})();
