'use strict';

const EXTRA_CABINET_ART = (() => {
  const AX = 18, AY = 18, AW = 476, AH = 300, AX2 = 494, AY2 = 318;

  function rng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rgba(hex, a) {
    const h = hex.charAt(0) === '#' ? hex.slice(1) : hex;
    const full = h.length === 3
      ? h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2)
      : h;
    const n = parseInt(full, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  function mixHex(a, b, t) {
    const pa = parseInt(a.slice(1), 16);
    const pb = parseInt(b.slice(1), 16);
    const ar = (pa >> 16) & 255, ag = (pa >> 8) & 255, ab = pa & 255;
    const br = (pb >> 16) & 255, bg = (pb >> 8) & 255, bb = pb & 255;
    const k = Math.max(0, Math.min(1, t));
    return 'rgb(' + Math.round(ar + (br - ar) * k) + ',' + Math.round(ag + (bg - ag) * k) + ',' + Math.round(ab + (bb - ab) * k) + ')';
  }

  function rr(x, px, py, w, h, rad) {
    const r = Math.max(0, Math.min(rad == null ? 0 : rad, w / 2, h / 2));
    x.beginPath();
    x.moveTo(px + r, py);
    x.arcTo(px + w, py, px + w, py + h, r);
    x.arcTo(px + w, py + h, px, py + h, r);
    x.arcTo(px, py + h, px, py, r);
    x.arcTo(px, py, px + w, py, r);
    x.closePath();
  }

  function poly(x, pts, close) {
    x.beginPath();
    if (!pts.length) return;
    x.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) x.lineTo(pts[i][0], pts[i][1]);
    if (close !== false) x.closePath();
  }

  function glow(x, px, py, rad, color, alpha) {
    const g = x.createRadialGradient(px, py, 0, px, py, rad);
    g.addColorStop(0, rgba(color, alpha == null ? 0.65 : alpha));
    g.addColorStop(1, rgba(color, 0));
    x.fillStyle = g;
    x.beginPath();
    x.arc(px, py, rad, 0, Math.PI * 2);
    x.fill();
  }

  function sparkle(x, px, py, s, color) {
    x.save();
    x.fillStyle = color;
    x.beginPath();
    x.moveTo(px, py - s);
    x.quadraticCurveTo(px, py, px + s, py);
    x.quadraticCurveTo(px, py, px, py + s);
    x.quadraticCurveTo(px, py, px - s, py);
    x.quadraticCurveTo(px, py, px, py - s);
    x.fill();
    x.restore();
  }

  function bevelCell(x, px, py, s, color, gap) {
    const pad = gap == null ? 0.8 : gap;
    const r = Math.min(3.2, s * 0.2);
    rr(x, px + pad, py + pad, s - pad * 2, s - pad * 2, r);
    x.fillStyle = color;
    x.fill();
    x.save();
    rr(x, px + pad, py + pad, s - pad * 2, s - pad * 2, r);
    x.clip();
    x.fillStyle = 'rgba(255,255,255,0.34)';
    poly(x, [[px, py], [px + s * 0.62, py], [px, py + s * 0.62]]);
    x.fill();
    x.fillStyle = 'rgba(0,0,0,0.26)';
    poly(x, [[px + s, py + s], [px + s * 0.38, py + s], [px + s, py + s * 0.38]]);
    x.fill();
    x.restore();
    x.strokeStyle = 'rgba(255,255,255,0.3)';
    x.lineWidth = 1;
    rr(x, px + pad, py + pad, s - pad * 2, s - pad * 2, r);
    x.stroke();
  }

  function crt(x) {
    x.save();
    x.fillStyle = 'rgba(0,0,0,0.048)';
    for (let y = AY; y < AY2; y += 3) x.fillRect(AX, y, AW, 1);
    const g = x.createRadialGradient(256, 168, 110, 256, 168, 330);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.72, 'rgba(0,0,0,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0.5)');
    x.fillStyle = g;
    x.fillRect(AX, AY, AW, AH);
    x.restore();
  }

  function begin(x, base) {
    x.save();
    x.beginPath();
    x.rect(AX, AY, AW, AH);
    x.clip();
    x.fillStyle = base;
    x.fillRect(AX, AY, AW, AH);
  }

  function end(x) {
    crt(x);
    x.restore();
  }

  const BS_PAL = ['#55F6EE', '#9168FF', '#FFD35B', '#FF637C', '#91EB77', '#599BFF', '#EE70EB'];

  function blockshift(x, col, acc) {
    begin(x, '#090D25');
    const r = rng(4101);

    for (let i = 0; i < 90; i++) {
      const sx = AX + r() * AW;
      const sy = AY + r() * 165;
      const sr = 0.5 + r() * 1.3;
      x.globalAlpha = 0.25 + r() * 0.65;
      x.fillStyle = r() < 0.3 ? '#B9F6FF' : '#FFFFFF';
      x.beginPath();
      x.arc(sx, sy, sr, 0, Math.PI * 2);
      x.fill();
    }
    x.globalAlpha = 1;

    const aCols = ['#55F6EE', '#9168FF', '#91EB77', '#599BFF'];
    for (let i = 0; i < 4; i++) {
      const yBase = 54 + i * 26;
      const grd = x.createLinearGradient(AX, yBase, AX2, yBase + 30);
      grd.addColorStop(0, rgba(aCols[i], 0));
      grd.addColorStop(0.35, rgba(aCols[i], 0.16));
      grd.addColorStop(0.7, rgba(aCols[(i + 1) % 4], 0.13));
      grd.addColorStop(1, rgba(aCols[i], 0));
      x.strokeStyle = grd;
      x.lineWidth = 16 + i * 5;
      x.lineCap = 'round';
      x.beginPath();
      x.moveTo(AX - 10, yBase + 26);
      x.bezierCurveTo(140, yBase - 34 + i * 8, 300, yBase + 52 - i * 6, AX2 + 10, yBase + 4);
      x.stroke();
    }

    const cell = 15;
    const baseY = AY2;
    let tx = AX;
    let pi = 0;
    while (tx < AX2) {
      const tw = cell * (1 + Math.floor(r() * 2.4));
      const th = cell * (2 + Math.floor(r() * 4));
      const topY = Math.max(228, baseY - th);
      const c1 = BS_PAL[pi % BS_PAL.length];
      const c2 = BS_PAL[(pi + 2) % BS_PAL.length];
      for (let yy = baseY - cell; yy >= topY - 0.01; yy -= cell) {
        const rowIdx = Math.round((baseY - yy) / cell);
        for (let xx = tx; xx < Math.min(tx + tw, AX2); xx += cell) {
          const w = Math.min(cell, AX2 - xx);
          if (w <= 1) continue;
          bevelCell(x, xx, yy, w, rowIdx % 2 === 0 ? c1 : c2, 0.8);
        }
      }
      const midX = Math.min(tx + tw / 2, AX2 - 6);
      x.fillStyle = rgba(c1, 0.9);
      poly(x, [[midX - 5, topY], [midX, topY - 9], [midX + 5, topY]]);
      x.fill();
      tx += tw;
      pi++;
    }

    const wx = 163, wy = 30, ww = 150, wh = 270;
    x.save();
    rr(x, wx, wy, ww, wh, 6);
    x.fillStyle = 'rgba(5,8,28,0.62)';
    x.fill();
    x.clip();
    x.strokeStyle = '#26375B';
    x.globalAlpha = 0.85;
    x.lineWidth = 1;
    for (let gx = wx; gx <= wx + ww; gx += 15) {
      x.beginPath();
      x.moveTo(gx + 0.5, wy);
      x.lineTo(gx + 0.5, wy + wh);
      x.stroke();
    }
    for (let gy = wy; gy <= wy + wh; gy += 15) {
      x.beginPath();
      x.moveTo(wx, gy + 0.5);
      x.lineTo(wx + ww, gy + 0.5);
      x.stroke();
    }
    x.globalAlpha = 1;
    x.restore();

    rr(x, wx, wy, ww, wh, 6);
    x.strokeStyle = rgba(acc, 0.55);
    x.lineWidth = 2;
    x.stroke();
    rr(x, wx + 3, wy + 3, ww - 6, wh - 6, 4);
    x.strokeStyle = rgba(acc, 0.18);
    x.lineWidth = 1;
    x.stroke();

    const cw = 15;
    const ghost = [[3, 13], [4, 13], [5, 13], [4, 14]];
    x.save();
    x.fillStyle = rgba(acc, 0.12);
    x.strokeStyle = rgba(acc, 0.75);
    x.lineWidth = 1.5;
    x.setLineDash([4, 3]);
    for (const [gc, gr] of ghost) {
      const px = wx + gc * cw, py = wy + gr * cw;
      rr(x, px + 1.5, py + 1.5, cw - 3, cw - 3, 3);
      x.fill();
      x.stroke();
    }
    x.restore();

    const piece = [[3, 5], [4, 5], [5, 5], [4, 6]];
    glow(x, wx + 4.5 * cw, wy + 6 * cw, 46, acc, 0.28);
    for (const [pc, pr] of piece) bevelCell(x, wx + pc * cw, wy + pr * cw, cw, acc, 1);

    const rowY = wy + 15 * cw + 3;
    x.save();
    const lg = x.createLinearGradient(wx, 0, wx + ww, 0);
    lg.addColorStop(0, rgba('#FFD35B', 0));
    lg.addColorStop(0.3, rgba('#FFD35B', 0.5));
    lg.addColorStop(0.5, rgba('#FFFFFF', 0.85));
    lg.addColorStop(0.7, rgba(acc, 0.55));
    lg.addColorStop(1, rgba(acc, 0));
    x.fillStyle = lg;
    x.fillRect(wx, rowY, ww, 4);
    x.restore();
    sparkle(x, wx + 25, rowY - 12, 6, 'rgba(255,255,255,0.9)');
    sparkle(x, wx + 68, rowY + 10, 5, '#FFD35B');
    sparkle(x, wx + 112, rowY - 16, 7, 'rgba(255,255,255,0.9)');
    sparkle(x, wx + 134, rowY + 4, 5, acc);

    const hx = 52, hy = 122, hs = 84;
    rr(x, hx, hy, hs, hs, 10);
    x.fillStyle = rgba(acc, 0.06);
    x.fill();
    x.strokeStyle = rgba(acc, 0.45);
    x.lineWidth = 1.5;
    x.setLineDash([6, 4]);
    x.stroke();
    x.setLineDash([]);
    x.fillStyle = rgba('#B9F6FF', 0.7);
    x.font = 'bold 10px monospace';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText('HOLD', hx + hs / 2, hy + 14);
    const mini = 16;
    const mox = hx + (hs - mini * 2) / 2;
    const moy = hy + 28;
    bevelCell(x, mox, moy, mini, '#9168FF', 1.2);
    bevelCell(x, mox + mini, moy, mini, '#55F6EE', 1.2);
    bevelCell(x, mox + mini, moy + mini, mini, '#FFD35B', 1.2);
    bevelCell(x, mox, moy + mini, mini, '#FF637C', 1.2);

    const pvX = 350, pvY = 62, pvW = 124, pvH = 234;
    rr(x, pvX, pvY, pvW, pvH, 12);
    x.fillStyle = 'rgba(10,15,44,0.78)';
    x.fill();
    x.strokeStyle = rgba(acc, 0.3);
    x.lineWidth = 1.5;
    x.stroke();
    x.fillStyle = rgba('#B9F6FF', 0.65);
    x.font = 'bold 10px monospace';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText('NEXT', pvX + pvW / 2, pvY + 16);
    const previews = [
      { cells: [[1, 0], [2, 0], [0, 1], [1, 1]], color: '#9168FF' },
      { cells: [[0, 0], [0, 1], [0, 2], [1, 2]], color: '#FFD35B' },
      { cells: [[0, 0], [1, 0], [0, 1], [1, 1]], color: '#FF637C' }
    ];
    const pCell = 14;
    for (let i = 0; i < previews.length; i++) {
      const slotY = pvY + 32 + i * 66;
      rr(x, pvX + 12, slotY, pvW - 24, 58, 8);
      x.fillStyle = 'rgba(255,255,255,0.035)';
      x.fill();
      x.strokeStyle = rgba(acc, 0.14);
      x.lineWidth = 1;
      x.stroke();
      const pv = previews[i];
      let minC = 99, maxC = -99, minR = 99, maxR = -99;
      for (const [c, rw] of pv.cells) {
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
        if (rw < minR) minR = rw;
        if (rw > maxR) maxR = rw;
      }
      const ox = pvX + pvW / 2 - ((maxC - minC + 1) * pCell) / 2;
      const oy = slotY + 29 - ((maxR - minR + 1) * pCell) / 2;
      for (const [c, rw] of pv.cells) {
        bevelCell(x, ox + (c - minC) * pCell, oy + (rw - minR) * pCell, pCell, pv.color, 1);
      }
    }

    end(x);
  }

  function midmaze(x, col, acc) {
    begin(x, '#06091C');
    glow(x, 256, 168, 260, '#14246A', 0.35);

    const cols = 15, rows = 9;
    const mx = 43, my = 33, mw = 426, mh = 269;
    const cw = mw / cols, ch = mh / rows;
    const r = rng(5240);
    const grid = [];
    for (let i = 0; i < cols * rows; i++) grid.push({ v: false, w: 15 });
    grid[0].v = true;
    const stack = [{ c: 0, rw: 0 }];
    const dirs = [[0, -1, 1, 4], [1, 0, 2, 8], [0, 1, 4, 1], [-1, 0, 8, 2]];
    while (stack.length) {
      const cur = stack[stack.length - 1];
      const opts = [];
      for (let d = 0; d < 4; d++) {
        const nc = cur.c + dirs[d][0];
        const nr = cur.rw + dirs[d][1];
        if (nc >= 0 && nc < cols && nr >= 0 && nr < rows && !grid[nr * cols + nc].v) {
          opts.push({ nc: nc, nr: nr, bit: dirs[d][2], opp: dirs[d][3] });
        }
      }
      if (!opts.length) { stack.pop(); continue; }
      const pick = opts[Math.floor(r() * opts.length)];
      const a = cur.rw * cols + cur.c;
      const b = pick.nr * cols + pick.nc;
      grid[a].w &= ~pick.bit;
      grid[b].w &= ~pick.opp;
      grid[b].v = true;
      stack.push({ c: pick.nc, rw: pick.nr });
    }

    const openCell = (c, rw) => {
      if (c < 0 || c >= cols || rw < 0 || rw >= rows) return;
      const idx = rw * cols + c;
      if (grid[idx].w & 1) {
        grid[idx].w &= ~1;
        if (rw > 0) grid[(rw - 1) * cols + c].w &= ~4;
      }
      if (grid[idx].w & 2) {
        grid[idx].w &= ~2;
        if (c < cols - 1) grid[rw * cols + c + 1].w &= ~8;
      }
      if (grid[idx].w & 4) {
        grid[idx].w &= ~4;
        if (rw < rows - 1) grid[(rw + 1) * cols + c].w &= ~1;
      }
      if (grid[idx].w & 8) {
        grid[idx].w &= ~8;
        if (c > 0) grid[rw * cols + c - 1].w &= ~2;
      }
    };
    const plaza = [[2, 7], [3, 2], [11, 2], [12, 7], [7, 6], [1, 1], [13, 6], [7, 4], [6, 4], [8, 4], [7, 3], [7, 5]];
    for (const p of plaza) openCell(p[0], p[1]);

    x.fillStyle = 'rgba(12,20,58,0.72)';
    x.fillRect(mx, my, mw, mh);
    for (let i = 0; i < 160; i++) {
      const dx = mx + 4 + r() * (mw - 8);
      const dy = my + 4 + r() * (mh - 8);
      x.fillStyle = r() < 0.5 ? 'rgba(120,147,255,0.16)' : 'rgba(255,216,74,0.12)';
      x.fillRect(dx, dy, 2, 2);
    }

    const segs = [];
    for (let rw = 0; rw < rows; rw++) {
      for (let c = 0; c < cols; c++) {
        const cellW = grid[rw * cols + c].w;
        const x0 = mx + c * cw;
        const y0 = my + rw * ch;
        const x1 = c === cols - 1 ? mx + mw : mx + (c + 1) * cw;
        const y1 = rw === rows - 1 ? my + mh : my + (rw + 1) * ch;
        if (cellW & 1) segs.push([x0, y0, x1, y0]);
        if (cellW & 2) segs.push([x1, y0, x1, y1]);
        if (cellW & 4) segs.push([x0, y1, x1, y1]);
        if (cellW & 8) segs.push([x0, y0, x0, y1]);
      }
    }
    const strokeSegs = (color, width, alpha) => {
      x.save();
      x.globalAlpha = alpha;
      x.strokeStyle = color;
      x.lineWidth = width;
      x.lineCap = 'round';
      x.lineJoin = 'round';
      x.beginPath();
      for (const s of segs) {
        x.moveTo(s[0], s[1]);
        x.lineTo(s[2], s[3]);
      }
      x.stroke();
      x.restore();
    };
    strokeSegs('#344EFF', 7, 0.22);
    strokeSegs('#344EFF', 3.6, 1);
    strokeSegs('#7893FF', 1.3, 1);

    const sentry = (px, py, color) => {
      for (let i = 1; i <= 4; i++) {
        const mxp = px - i * 8;
        const myp = py + (i % 2 === 0 ? 3 : -2);
        x.fillStyle = 'rgba(255,255,255,' + (0.5 - i * 0.11) + ')';
        x.beginPath();
        x.arc(mxp, myp, 3.2 - i * 0.55, 0, Math.PI * 2);
        x.fill();
      }
      glow(x, px, py, 24, color, 0.55);
      x.fillStyle = color;
      x.beginPath();
      x.arc(px, py, 9, 0, Math.PI * 2);
      x.fill();
      x.fillStyle = 'rgba(255,255,255,0.85)';
      x.beginPath();
      x.arc(px - 2.5, py - 2.5, 3, 0, Math.PI * 2);
      x.fill();
      x.strokeStyle = color;
      x.lineWidth = 2;
      x.globalAlpha = 0.5;
      x.beginPath();
      x.arc(px, py, 13, 0, Math.PI * 2);
      x.stroke();
      x.globalAlpha = 1;
    };
    sentry(mx + 3.5 * cw, my + 2.5 * ch, '#FF526C');
    sentry(mx + 11.5 * cw, my + 2.5 * ch, '#F689E2');
    sentry(mx + 12.5 * cw, my + 7.5 * ch, '#51E7F5');
    sentry(mx + 7.5 * cw, my + 6.5 * ch, '#FF9847');

    const node = (px, py, color) => {
      glow(x, px, py, 34, color, 0.4);
      x.strokeStyle = color;
      x.lineWidth = 2.5;
      x.beginPath();
      x.arc(px, py, 20, 0, Math.PI * 2);
      x.stroke();
      x.globalAlpha = 0.7;
      x.lineWidth = 1.5;
      x.beginPath();
      x.arc(px, py, 13, 0, Math.PI * 2);
      x.stroke();
      x.globalAlpha = 1;
      x.fillStyle = color;
      poly(x, [[px - 4, py - 8], [px + 2, py - 1], [px - 1, py - 1], [px + 4, py + 8], [px - 2, py + 1], [px + 1, py + 1]]);
      x.fill();
      for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2 + Math.PI / 4;
        x.strokeStyle = color;
        x.lineWidth = 1.5;
        x.beginPath();
        x.moveTo(px + Math.cos(a) * 22, py + Math.sin(a) * 22);
        x.lineTo(px + Math.cos(a) * 28, py + Math.sin(a) * 28);
        x.stroke();
      }
    };
    node(mx + 1.5 * cw, my + 1.5 * ch, '#51E7F5');
    node(mx + 13.5 * cw, my + 6.5 * ch, '#FF526C');

    const wbx = 256, wby = 167.5;
    rr(x, wbx - 31, wby - 25, 62, 50, 8);
    x.fillStyle = '#0E1846';
    x.fill();
    x.strokeStyle = '#7893FF';
    x.lineWidth = 2;
    x.stroke();
    x.strokeStyle = '#FFD84A';
    x.lineWidth = 2;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      x.beginPath();
      x.moveTo(wbx + sx * 31, wby + sy * 25 - sy * 10);
      x.lineTo(wbx + sx * 31, wby + sy * 25);
      x.lineTo(wbx + sx * 31 - sx * 10, wby + sy * 25);
      x.stroke();
    }
    x.save();
    x.translate(wbx, wby);
    x.fillStyle = '#FFD84A';
    for (let k = 0; k < 8; k++) {
      x.save();
      x.rotate(k * Math.PI / 4);
      x.fillRect(-2.5, -15, 5, 6);
      x.restore();
    }
    x.beginPath();
    x.arc(0, 0, 10, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = '#0E1846';
    x.beginPath();
    x.arc(0, 0, 4.5, 0, Math.PI * 2);
    x.fill();
    x.restore();

    const cpx = mx + 2.5 * cw, cpy = my + 7.5 * ch;
    glow(x, cpx, cpy, 44, '#FFD84A', 0.5);
    x.save();
    x.lineCap = 'round';
    x.beginPath();
    x.moveTo(cpx - 8, cpy + 2);
    x.bezierCurveTo(cpx - 20, cpy + 10, cpx - 30, cpy - 4, cpx - 42, cpy + 6);
    x.globalAlpha = 0.4;
    x.strokeStyle = '#FF7A5C';
    x.lineWidth = 7;
    x.stroke();
    x.globalAlpha = 1;
    x.lineWidth = 3.5;
    x.stroke();
    x.restore();
    x.strokeStyle = '#FFD84A';
    x.lineWidth = 2;
    x.beginPath();
    x.arc(cpx, cpy - 13, 5, Math.PI, 0);
    x.stroke();
    rr(x, cpx - 8, cpy - 11, 16, 22, 4);
    x.fillStyle = '#FFD84A';
    x.fill();
    rr(x, cpx - 4.5, cpy - 7, 9, 14, 2.5);
    x.fillStyle = '#FFF5C2';
    x.fill();
    x.strokeStyle = 'rgba(96,58,0,0.45)';
    x.lineWidth = 1;
    x.beginPath();
    x.moveTo(cpx, cpy - 7);
    x.lineTo(cpx, cpy + 7);
    x.moveTo(cpx - 4.5, cpy);
    x.lineTo(cpx + 4.5, cpy);
    x.stroke();

    end(x);
  }

  function nova(x, col, acc) {
    begin(x, '#030C14');
    const r = rng(9771);

    x.save();
    x.strokeStyle = '#103040';
    x.lineWidth = 1.2;
    for (let i = 0; i < 5; i++) {
      const rad = 95 + i * 58;
      x.globalAlpha = 0.55 - i * 0.06;
      x.beginPath();
      x.arc(256, 168, rad, 0, Math.PI * 2);
      x.stroke();
    }
    x.globalAlpha = 0.7;
    x.lineWidth = 1;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      x.beginPath();
      x.moveTo(256 + Math.cos(a) * 150, 168 + Math.sin(a) * 150);
      x.lineTo(256 + Math.cos(a) * 160, 168 + Math.sin(a) * 160);
      x.stroke();
    }
    x.restore();

    for (let i = 0; i < 70; i++) {
      const sx = AX + r() * AW;
      const sy = AY + r() * AH;
      const sr = 0.4 + r() * 1.5;
      x.globalAlpha = 0.25 + r() * 0.7;
      x.fillStyle = r() < 0.25 ? '#66FFE0' : '#DDF8FF';
      x.beginPath();
      x.arc(sx, sy, sr, 0, Math.PI * 2);
      x.fill();
    }
    x.globalAlpha = 1;

    const asteroid = (cx, cy, rad, seed) => {
      const ar = rng(seed);
      const n = 8 + Math.floor(ar() * 3);
      const pts = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const rr2 = rad * (0.72 + ar() * 0.36);
        pts.push([cx + Math.cos(a) * rr2, cy + Math.sin(a) * rr2]);
      }
      poly(x, pts);
      x.fillStyle = '#12283A';
      x.fill();
      x.strokeStyle = '#90B9D2';
      x.lineWidth = 1.8;
      x.stroke();
      x.save();
      poly(x, pts);
      x.clip();
      x.fillStyle = 'rgba(144,185,210,0.16)';
      poly(x, [[cx - rad, cy - rad], [cx + rad * 0.4, cy - rad], [cx - rad * 0.2, cy + rad * 0.2]]);
      x.fill();
      x.strokeStyle = 'rgba(144,185,210,0.55)';
      x.lineWidth = 1;
      for (let f = 0; f < 3; f++) {
        const a1 = ar() * Math.PI * 2;
        const a2 = a1 + 0.8 + ar() * 1.4;
        x.beginPath();
        x.moveTo(cx + Math.cos(a1) * rad * 0.25, cy + Math.sin(a1) * rad * 0.25);
        x.lineTo(cx + Math.cos(a1 + 0.3) * rad * 0.55, cy + Math.sin(a1 + 0.3) * rad * 0.55);
        x.lineTo(cx + Math.cos(a2) * rad * 0.78, cy + Math.sin(a2) * rad * 0.78);
        x.stroke();
      }
      x.strokeStyle = 'rgba(102,255,224,0.2)';
      x.beginPath();
      x.moveTo(cx, cy);
      x.lineTo(cx + (pts[0][0] - cx) * 0.8, cy + (pts[0][1] - cy) * 0.8);
      x.stroke();
      x.restore();
    };
    asteroid(96, 226, 32, 31);
    asteroid(118, 92, 36, 32);
    asteroid(392, 236, 30, 33);
    asteroid(286, 274, 22, 34);
    asteroid(424, 156, 24, 35);

    const ex0 = 438, ey0 = 64;
    glow(x, ex0, ey0, 54, '#FFD676', 0.55);
    const er = rng(606);
    x.save();
    for (let i = 0; i < 12; i++) {
      const a = er() * Math.PI * 2;
      const l1 = 8 + er() * 14;
      const l2 = l1 + 12 + er() * 26;
      x.strokeStyle = i % 3 === 0 ? '#FFD676' : '#66FFE0';
      x.lineWidth = i % 3 === 0 ? 2 : 1.4;
      x.globalAlpha = 0.75;
      x.beginPath();
      x.moveTo(ex0 + Math.cos(a) * l1, ey0 + Math.sin(a) * l1);
      x.lineTo(ex0 + Math.cos(a) * l2, ey0 + Math.sin(a) * l2);
      x.stroke();
    }
    x.restore();
    glow(x, ex0, ey0, 24, '#FFD676', 0.9);
    x.fillStyle = '#FFD676';
    x.beginPath();
    x.arc(ex0, ey0, 7, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = '#FFF6D0';
    x.beginPath();
    x.arc(ex0 - 2, ey0 - 2, 2.5, 0, Math.PI * 2);
    x.fill();

    const shots = [[282, 141, 316, 118], [320, 115, 350, 95], [354, 92, 380, 76]];
    x.save();
    x.lineCap = 'round';
    for (const s of shots) {
      x.strokeStyle = 'rgba(102,255,224,0.3)';
      x.lineWidth = 6;
      x.beginPath();
      x.moveTo(s[0], s[1]);
      x.lineTo(s[2], s[3]);
      x.stroke();
      x.strokeStyle = '#E0FFFF';
      x.lineWidth = 2;
      x.beginPath();
      x.moveTo(s[0], s[1]);
      x.lineTo(s[2], s[3]);
      x.stroke();
      glow(x, s[2], s[3], 8, '#66FFE0', 0.8);
    }
    x.restore();

    x.save();
    x.translate(245, 163);
    x.rotate(-0.51);
    const pg = x.createLinearGradient(-26, 0, -78, 0);
    pg.addColorStop(0, 'rgba(102,255,224,0.9)');
    pg.addColorStop(0.45, 'rgba(102,255,224,0.45)');
    pg.addColorStop(1, 'rgba(102,255,224,0)');
    x.fillStyle = pg;
    poly(x, [[-26, -7], [-74, 0], [-26, 7]]);
    x.fill();
    x.fillStyle = 'rgba(224,255,255,0.85)';
    poly(x, [[-26, -3.5], [-52, 0], [-26, 3.5]]);
    x.fill();
    x.fillStyle = '#0B2230';
    x.strokeStyle = '#E0FFFF';
    x.lineWidth = 2;
    poly(x, [[-4, -8], [-24, -22], [-31, -18], [-17, -6]]);
    x.fill();
    x.stroke();
    poly(x, [[-4, 8], [-24, 22], [-31, 18], [-17, 6]]);
    x.fill();
    x.stroke();
    poly(x, [[36, 0], [12, -7], [-18, -9], [-27, -4], [-27, 4], [-18, 9], [12, 7]]);
    x.fillStyle = '#0B2230';
    x.fill();
    x.strokeStyle = '#E0FFFF';
    x.lineWidth = 2.2;
    x.stroke();
    x.strokeStyle = 'rgba(224,255,255,0.55)';
    x.lineWidth = 1;
    x.beginPath();
    x.moveTo(28, 0);
    x.lineTo(-22, 0);
    x.stroke();
    x.fillStyle = '#66FFE0';
    poly(x, [[14, 0], [4, -3.5], [4, 3.5]]);
    x.fill();
    x.restore();
    glow(x, 245 - 30 * Math.cos(0.51), 163 + 30 * Math.sin(0.51), 26, '#66FFE0', 0.35);

    end(x);
  }

  const scenes = {
    blockshift: blockshift,
    midmaze: midmaze,
    nova: nova
  };

  function voltage(x, col, acc) {
    begin(x, '#170D27');
    glow(x, 256, 168, 250, '#3A1C5C', 0.45);
    const fg = x.createLinearGradient(0, 250, 0, AY2);
    fg.addColorStop(0, 'rgba(196,44,100,0)');
    fg.addColorStop(1, 'rgba(196,44,100,0.22)');
    x.fillStyle = fg;
    x.fillRect(AX, 250, AW, AY2 - 250);

    const arcPts = [
      [[58, 40], [48, 82], [66, 108], [40, 150], [62, 186], [42, 236], [58, 286]],
      [[100, 62], [88, 104], [108, 132], [82, 176], [104, 214], [86, 262]],
      [[116, 96], [104, 132], [118, 160], [98, 198], [112, 230]]
    ];
    const drawBolt = (pts, mirror) => {
      const mapX = (px) => mirror ? 512 - px : px;
      x.save();
      x.lineJoin = 'round';
      x.lineCap = 'round';
      x.strokeStyle = 'rgba(255,207,89,0.22)';
      x.lineWidth = 8;
      x.beginPath();
      x.moveTo(mapX(pts[0][0]), pts[0][1]);
      for (let i = 1; i < pts.length; i++) x.lineTo(mapX(pts[i][0]), pts[i][1]);
      x.stroke();
      x.strokeStyle = '#FFCF59';
      x.lineWidth = 2;
      x.beginPath();
      x.moveTo(mapX(pts[0][0]), pts[0][1]);
      for (let i = 1; i < pts.length; i++) x.lineTo(mapX(pts[i][0]), pts[i][1]);
      x.stroke();
      x.strokeStyle = 'rgba(255,255,255,0.7)';
      x.lineWidth = 0.8;
      x.beginPath();
      x.moveTo(mapX(pts[0][0]), pts[0][1]);
      for (let i = 1; i < pts.length; i++) x.lineTo(mapX(pts[i][0]), pts[i][1]);
      x.stroke();
      x.restore();
    };
    for (const pts of arcPts) {
      drawBolt(pts, false);
      drawBolt(pts, true);
    }

    const tx = 146, ty = 27, tw = 220, th = 282;
    rr(x, tx, ty, tw, th, 16);
    const tg = x.createLinearGradient(tx, ty, tx, ty + th);
    tg.addColorStop(0, '#1D1238');
    tg.addColorStop(0.5, '#120B24');
    tg.addColorStop(1, '#0B0718');
    x.fillStyle = tg;
    x.fill();
    x.strokeStyle = '#CABAD9';
    x.lineWidth = 3;
    x.stroke();
    rr(x, tx + 5, ty + 5, tw - 10, th - 10, 12);
    x.strokeStyle = 'rgba(202,186,217,0.35)';
    x.lineWidth = 1.2;
    x.stroke();

    const chrome = (pts, width) => {
      x.save();
      x.lineCap = 'round';
      x.lineJoin = 'round';
      x.strokeStyle = 'rgba(202,186,217,0.28)';
      x.lineWidth = width + 3;
      poly(x, pts, false);
      x.stroke();
      x.strokeStyle = '#CABAD9';
      x.lineWidth = width;
      poly(x, pts, false);
      x.stroke();
      x.strokeStyle = 'rgba(255,255,255,0.8)';
      x.lineWidth = Math.max(0.8, width * 0.32);
      poly(x, pts, false);
      x.stroke();
      x.restore();
    };
    chrome([[tx + 20, ty + 52], [tx + 16, ty + 150], [tx + 34, ty + 236], [tx + 68, ty + 268]], 4);
    chrome([[tx + tw - 20, ty + 52], [tx + tw - 16, ty + 150], [tx + tw - 34, ty + 236], [tx + tw - 68, ty + 268]], 4);
    chrome([[tx + 20, ty + 52], [tx + 48, ty + 28], [tx + tw / 2, ty + 21], [tx + tw - 48, ty + 28], [tx + tw - 20, ty + 52]], 3.5);

    const bumper = (px, py, rad, color) => {
      glow(x, px, py, rad * 2.4, color, 0.5);
      x.fillStyle = color;
      x.beginPath();
      x.arc(px, py, rad, 0, Math.PI * 2);
      x.fill();
      x.fillStyle = 'rgba(0,0,0,0.22)';
      x.beginPath();
      x.arc(px, py, rad * 0.62, 0, Math.PI * 2);
      x.fill();
      x.strokeStyle = 'rgba(255,255,255,0.85)';
      x.lineWidth = 2;
      x.beginPath();
      x.arc(px, py, rad - 1.5, Math.PI * 1.05, Math.PI * 1.6);
      x.stroke();
      x.fillStyle = '#FFFFFF';
      x.beginPath();
      x.arc(px, py, rad * 0.24, 0, Math.PI * 2);
      x.fill();
    };
    bumper(tx + 66, ty + 84, 16, '#F54388');
    bumper(tx + 154, ty + 84, 16, '#FFCF59');
    bumper(tx + 110, ty + 132, 16, '#56ECFF');

    const dtCols = ['#F54388', '#FFCF59', '#56ECFF', '#F54388', '#FFCF59'];
    for (let i = 0; i < 5; i++) {
      const dx = tx + 43 + i * 28;
      const dy = ty + 176;
      glow(x, dx + 11, dy + 5, 20, dtCols[i], 0.35);
      rr(x, dx, dy, 22, 10, 3);
      x.fillStyle = dtCols[i];
      x.fill();
      x.strokeStyle = 'rgba(255,255,255,0.65)';
      x.lineWidth = 1;
      x.stroke();
      x.fillStyle = 'rgba(255,255,255,0.55)';
      x.fillRect(dx + 3, dy + 2.5, 12, 2);
    }

    const flipper = (px, py, dir) => {
      const tipX = px + dir * 42;
      const tipY = py + 14;
      x.save();
      glow(x, px + dir * 20, py + 7, 30, '#FF69BB', 0.35);
      x.fillStyle = '#FF4D9E';
      x.strokeStyle = '#FF9BD2';
      x.lineWidth = 1.5;
      poly(x, [
        [px, py - 5],
        [px + dir * 14, py - 2],
        [tipX, tipY - 1.5],
        [tipX, tipY + 2.5],
        [px + dir * 14, py + 7],
        [px, py + 6]
      ]);
      x.fill();
      x.stroke();
      x.fillStyle = 'rgba(255,255,255,0.55)';
      x.beginPath();
      x.arc(px, py, 2.5, 0, Math.PI * 2);
      x.fill();
      x.restore();
    };
    flipper(tx + 58, ty + 244, 1);
    flipper(tx + 162, ty + 244, -1);

    const bx = 268, by = 236;
    x.save();
    x.strokeStyle = 'rgba(255,255,255,0.45)';
    x.lineWidth = 4;
    x.lineCap = 'round';
    x.setLineDash([6, 5]);
    x.beginPath();
    x.moveTo(bx + 4, by + 4);
    x.lineTo(bx + 18, by + 26);
    x.stroke();
    x.restore();
    glow(x, bx, by, 16, '#FFFFFF', 0.25);
    const bg = x.createRadialGradient(bx - 2.5, by - 2.5, 0.5, bx, by, 8);
    bg.addColorStop(0, '#FFFFFF');
    bg.addColorStop(0.45, '#D8D4E6');
    bg.addColorStop(1, '#7B6F94');
    x.fillStyle = bg;
    x.beginPath();
    x.arc(bx, by, 8, 0, Math.PI * 2);
    x.fill();
    x.strokeStyle = 'rgba(255,255,255,0.5)';
    x.lineWidth = 1;
    x.stroke();

    end(x);
  }

  function sunset(x, col, acc) {
    begin(x, '#6337AB');
    const skyTop = '#6337AB', skyBot = '#FF9670';
    const hor = 143;
    const sg = x.createLinearGradient(0, AY, 0, hor);
    sg.addColorStop(0, skyTop);
    sg.addColorStop(0.55, '#B85B98');
    sg.addColorStop(1, skyBot);
    x.fillStyle = sg;
    x.fillRect(AX, AY, AW, hor - AY);

    const sx = 334, sy = 93, sr = 48;
    x.save();
    x.beginPath();
    x.arc(sx, sy, sr, 0, Math.PI * 2);
    x.clip();
    const sung = x.createLinearGradient(0, sy - sr, 0, sy + sr);
    sung.addColorStop(0, '#FFF0A8');
    sung.addColorStop(0.5, '#FFE384');
    sung.addColorStop(1, '#FFB45E');
    x.fillStyle = sung;
    x.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
    const stripeYs = [6, 16, 27, 39];
    const stripeH = [2.5, 3.5, 4.5, 6];
    for (let i = 0; i < stripeYs.length; i++) {
      const yPos = sy + stripeYs[i];
      const tSky = Math.max(0, Math.min(1, (yPos - AY) / (hor - AY)));
      x.fillStyle = mixHex(skyTop, skyBot, Math.pow(tSky, 0.85));
      x.fillRect(sx - sr, yPos, sr * 2, stripeH[i]);
    }
    x.restore();
    glow(x, sx, sy, 88, '#FFE384', 0.28);

    x.fillStyle = '#3B2364';
    poly(x, [[AX, hor], [58, 100], [92, 124], [128, 88], [168, 122], [204, 106], [242, hor]]);
    x.fill();
    x.fillStyle = '#2A1B52';
    poly(x, [[AX, hor], [84, 116], [116, 132], [150, 112], [188, 134], [216, hor]]);
    x.fill();

    const oy = hor - 3;
    const og = x.createLinearGradient(0, oy, 0, AY2);
    og.addColorStop(0, '#2689B0');
    og.addColorStop(1, '#123B52');
    x.fillStyle = og;
    x.fillRect(AX, oy, 300 - AX, AY2 - oy);
    x.save();
    x.strokeStyle = 'rgba(180,245,255,0.35)';
    x.lineWidth = 1.5;
    x.lineCap = 'round';
    for (let i = 0; i < 14; i++) {
      const wy = oy + 6 + i * 7;
      const wx0 = 26 + (i * 37) % 96;
      x.beginPath();
      x.moveTo(wx0, wy);
      x.lineTo(wx0 + 18 + (i % 4) * 8, wy);
      x.stroke();
    }
    x.restore();

    x.save();
    const rg = x.createLinearGradient(0, hor, 0, AY2);
    rg.addColorStop(0, '#3A3B54');
    rg.addColorStop(0.5, '#45465F');
    rg.addColorStop(1, '#4E4F6B');
    x.fillStyle = rg;
    x.beginPath();
    x.moveTo(288, hor);
    x.quadraticCurveTo(204, 232, 42, AY2);
    x.lineTo(486, AY2);
    x.quadraticCurveTo(332, 232, 312, hor);
    x.closePath();
    x.fill();
    x.lineCap = 'butt';
    x.strokeStyle = '#FF493F';
    x.lineWidth = 7;
    x.beginPath();
    x.moveTo(288, hor);
    x.quadraticCurveTo(204, 232, 42, AY2);
    x.stroke();
    x.beginPath();
    x.moveTo(312, hor);
    x.quadraticCurveTo(332, 232, 486, AY2);
    x.stroke();
    x.strokeStyle = '#F5EFEA';
    x.lineWidth = 7;
    x.setLineDash([14, 14]);
    x.beginPath();
    x.moveTo(288, hor);
    x.quadraticCurveTo(204, 232, 42, AY2);
    x.stroke();
    x.beginPath();
    x.moveTo(312, hor);
    x.quadraticCurveTo(332, 232, 486, AY2);
    x.stroke();
    x.setLineDash([]);
    x.restore();

    const cpt = (t) => {
      const u = 1 - t;
      return [
        u * u * 300 + 2 * u * t * 268 + t * t * 264,
        u * u * hor + 2 * u * t * 232 + t * t * AY2
      ];
    };
    x.save();
    x.fillStyle = 'rgba(242,233,228,0.85)';
    for (let i = 0; i < 9; i++) {
      const t0 = 0.08 + i * 0.104;
      const t1 = t0 + 0.05;
      const p0 = cpt(t0);
      const p1 = cpt(t1);
      const w0 = 0.9 + t0 * 6.4;
      const w1 = 0.9 + t1 * 6.4;
      poly(x, [
        [p0[0] - w0 / 2, p0[1]],
        [p0[0] + w0 / 2, p0[1]],
        [p1[0] + w1 / 2, p1[1]],
        [p1[0] - w1 / 2, p1[1]]
      ]);
      x.fill();
    }
    x.restore();

    x.save();
    glow(x, 280, 181, 14, '#FF493F', 0.55);
    rr(x, 273, 175, 16, 9, 2.5);
    x.fillStyle = '#2B2F55';
    x.fill();
    rr(x, 276, 172, 10, 5, 2);
    x.fillStyle = '#3A4070';
    x.fill();
    x.fillStyle = '#FF493F';
    x.beginPath();
    x.arc(276.5, 181.5, 1.5, 0, Math.PI * 2);
    x.arc(285.5, 181.5, 1.5, 0, Math.PI * 2);
    x.fill();
    x.restore();

    const palm = (px, py, sc, lean) => {
      x.save();
      x.translate(px, py);
      x.scale(sc * lean, sc);
      x.strokeStyle = '#140E30';
      x.lineCap = 'round';
      x.lineWidth = 4.5;
      x.beginPath();
      x.moveTo(0, 0);
      x.quadraticCurveTo(6, -32, 14, -64);
      x.stroke();
      x.lineWidth = 3;
      const fx = 14, fy = -64;
      const fr = [[-26, -8, -34, 6], [-18, -20, -34, -18], [0, -26, 0, -40], [20, -18, 34, -22], [26, -6, 36, 8], [-8, -4, -18, 14]];
      for (const f of fr) {
        x.beginPath();
        x.moveTo(fx, fy);
        x.quadraticCurveTo(fx + f[0], fy + f[1], fx + f[2], fy + f[3]);
        x.stroke();
      }
      x.restore();
    };
    palm(56, 292, 1.2, 1);
    palm(430, 236, 0.85, -1);

    const cx = 251, baseY = 298;
    x.save();
    x.fillStyle = 'rgba(0,0,0,0.45)';
    x.beginPath();
    x.ellipse(cx, baseY + 2, 82, 9, 0, 0, Math.PI * 2);
    x.fill();
    rr(x, cx - 70, 276, 16, 24, 5);
    x.fillStyle = '#150F1E';
    x.fill();
    rr(x, cx + 54, 276, 16, 24, 5);
    x.fill();
    x.fillStyle = '#3B2E4E';
    rr(x, cx - 68, 280, 4, 16, 2);
    x.fill();
    rr(x, cx + 56, 280, 4, 16, 2);
    x.fill();

    const bodyG = x.createLinearGradient(0, 238, 0, 294);
    bodyG.addColorStop(0, '#FF6A52');
    bodyG.addColorStop(0.55, '#FF493F');
    bodyG.addColorStop(1, '#D42430');
    rr(x, cx - 76, 244, 152, 42, 14);
    x.fillStyle = bodyG;
    x.fill();
    x.strokeStyle = 'rgba(255,176,160,0.65)';
    x.lineWidth = 1.2;
    x.stroke();
    poly(x, [[cx - 38, 250], [cx - 28, 230], [cx + 28, 230], [cx + 38, 250]]);
    x.fillStyle = '#E33636';
    x.fill();
    x.strokeStyle = 'rgba(255,176,160,0.55)';
    x.stroke();
    rr(x, cx - 27, 234, 54, 12, 4);
    x.fillStyle = '#241533';
    x.fill();
    x.save();
    rr(x, cx - 27, 234, 54, 12, 4);
    x.clip();
    x.fillStyle = 'rgba(255,255,255,0.16)';
    poly(x, [[cx - 22, 234], [cx - 10, 234], [cx - 20, 246], [cx - 32, 246]]);
    x.fill();
    x.restore();
    rr(x, cx - 58, 240, 116, 6, 3);
    x.fillStyle = '#1C1424';
    x.fill();
    x.fillStyle = '#1C1424';
    x.fillRect(cx - 42, 246, 5, 6);
    x.fillRect(cx + 37, 246, 5, 6);

    glow(x, cx - 47, 258, 30, '#FF493F', 0.6);
    glow(x, cx + 47, 258, 30, '#FF493F', 0.6);
    rr(x, cx - 64, 254, 34, 8, 3);
    x.fillStyle = '#FF2D4E';
    x.fill();
    rr(x, cx + 30, 254, 34, 8, 3);
    x.fill();
    x.fillStyle = 'rgba(255,220,210,0.85)';
    x.fillRect(cx - 60, 256, 24, 2.5);
    x.fillRect(cx + 36, 256, 24, 2.5);
    rr(x, cx - 16, 266, 32, 10, 2);
    x.fillStyle = '#F4EEE9';
    x.fill();
    x.fillStyle = 'rgba(40,30,50,0.65)';
    x.fillRect(cx - 11, 269, 22, 2);
    x.fillRect(cx - 11, 273, 14, 2);
    rr(x, cx - 58, 282, 116, 10, 4);
    x.fillStyle = '#2A1220';
    x.fill();
    x.fillStyle = '#6A5A72';
    x.beginPath();
    x.arc(cx - 42, 287, 2.5, 0, Math.PI * 2);
    x.arc(cx + 42, 287, 2.5, 0, Math.PI * 2);
    x.fill();
    x.restore();

    end(x);
  }

  function beat(x, col, acc) {
    begin(x, '#0B071A');
    const laneCols = ['#48E4FF', '#A779FF', '#FF69BB', '#FFD65A'];
    const lx = 102, ly = 32, lw = 308, lh = 258, laneW = lw / 4;
    glow(x, 256, 160, 280, '#3A1C6E', 0.4);

    for (let i = 0; i < 4; i++) {
      const x0 = lx + i * laneW;
      const lg = x.createLinearGradient(0, ly, 0, ly + lh);
      lg.addColorStop(0, rgba(laneCols[i], 0.02));
      lg.addColorStop(0.7, rgba(laneCols[i], 0.1));
      lg.addColorStop(1, rgba(laneCols[i], 0.2));
      x.fillStyle = lg;
      x.fillRect(x0, ly, laneW, lh);
      x.strokeStyle = rgba(laneCols[i], 0.32);
      x.lineWidth = 1.5;
      x.strokeRect(x0 + 1, ly, laneW - 2, lh);
    }
    x.strokeStyle = 'rgba(255,255,255,0.16)';
    x.lineWidth = 2;
    x.strokeRect(lx, ly, lw, lh);

    for (let i = 0; i < 4; i++) {
      const px = lx + i * laneW + 12;
      const pw = laneW - 24;
      glow(x, lx + i * laneW + laneW / 2, 267, 32, laneCols[i], 0.4);
      rr(x, px, 260, pw, 14, 5);
      x.fillStyle = rgba(laneCols[i], 0.35);
      x.fill();
      x.strokeStyle = laneCols[i];
      x.lineWidth = 2;
      x.stroke();
      rr(x, px + 5, 264.5, pw - 10, 5, 2.5);
      x.fillStyle = '#FFFFFF';
      x.globalAlpha = 0.85;
      x.fill();
      x.globalAlpha = 1;
    }

    const note = (lane, y, shape) => {
      const cx = lx + lane * laneW + laneW / 2;
      const c = laneCols[lane];
      glow(x, cx, y, 26, c, 0.35);
      x.fillStyle = c;
      x.strokeStyle = 'rgba(255,255,255,0.85)';
      x.lineWidth = 1.5;
      if (shape === 'diamond') {
        poly(x, [[cx, y - 13], [cx + 22, y], [cx, y + 13], [cx - 22, y]]);
        x.fill();
        x.stroke();
        x.fillStyle = 'rgba(255,255,255,0.55)';
        poly(x, [[cx, y - 5], [cx + 9, y], [cx, y + 5], [cx - 9, y]]);
        x.fill();
      } else {
        rr(x, cx - 25, y - 8, 50, 16, 5);
        x.fill();
        x.stroke();
        x.fillStyle = 'rgba(255,255,255,0.55)';
        rr(x, cx - 16, y - 3, 32, 6, 3);
        x.fill();
      }
    };
    note(0, 62, 'diamond');
    note(0, 152, 'rect');
    note(0, 232, 'diamond');
    note(1, 104, 'rect');
    note(1, 196, 'rect');
    note(2, 82, 'rect');
    note(2, 132, 'rect');
    note(3, 66, 'rect');
    note(3, 126, 'diamond');
    note(3, 204, 'rect');

    const hx = lx + 2 * laneW + laneW / 2;
    const hg = x.createLinearGradient(0, 158, 0, 258);
    hg.addColorStop(0, rgba('#FF69BB', 0.65));
    hg.addColorStop(1, rgba('#FF69BB', 0.25));
    glow(x, hx, 206, 34, '#FF69BB', 0.3);
    rr(x, hx - 9, 158, 18, 100, 6);
    x.fillStyle = hg;
    x.fill();
    x.strokeStyle = '#FF69BB';
    x.lineWidth = 1.5;
    x.stroke();
    x.strokeStyle = 'rgba(255,255,255,0.65)';
    x.lineWidth = 3;
    x.beginPath();
    x.moveTo(hx, 166);
    x.lineTo(hx, 250);
    x.stroke();
    rr(x, hx - 14, 152, 28, 12, 5);
    x.fillStyle = '#FF69BB';
    x.fill();
    x.strokeStyle = 'rgba(255,255,255,0.8)';
    x.lineWidth = 1.2;
    x.stroke();

    const er = rng(5151);
    for (let i = 0; i < 10; i++) {
      const h = 20 + Math.floor(er() * 96);
      const c = laneCols[(i + 1) % 4];
      const bxL = 26 + i * 7;
      const bxR = 486 - i * 7 - 5;
      const by = 296 - h;
      x.fillStyle = rgba(c, 0.8);
      rr(x, bxL, by, 5, h, 2.5);
      x.fill();
      rr(x, bxR, by, 5, h, 2.5);
      x.fill();
      x.fillStyle = 'rgba(255,255,255,0.55)';
      x.fillRect(bxL + 1, by + 2, 1.5, Math.min(10, h - 4));
      x.fillRect(bxR + 1, by + 2, 1.5, Math.min(10, h - 4));
    }
    x.fillStyle = 'rgba(255,255,255,0.15)';
    x.fillRect(24, 296, 72, 2);
    x.fillRect(416, 296, 72, 2);

    const cbadgeX = 60, cbadgeY = 98;
    glow(x, cbadgeX, cbadgeY, 40, '#FF69BB', 0.4);
    x.beginPath();
    x.arc(cbadgeX, cbadgeY, 26, 0, Math.PI * 2);
    x.fillStyle = 'rgba(20,10,40,0.85)';
    x.fill();
    x.strokeStyle = '#FF69BB';
    x.lineWidth = 2.5;
    x.stroke();
    x.beginPath();
    x.arc(cbadgeX, cbadgeY, 20, 0, Math.PI * 2);
    x.strokeStyle = 'rgba(255,255,255,0.35)';
    x.lineWidth = 1;
    x.stroke();
    x.fillStyle = '#FFFFFF';
    x.font = 'bold 17px sans-serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText('128', cbadgeX, cbadgeY - 2);
    x.fillStyle = rgba('#FFD65A', 0.95);
    x.font = 'bold 7px sans-serif';
    x.fillText('COMBO', cbadgeX, cbadgeY + 13);

    x.save();
    rr(x, 196, 276, 120, 13, 6.5);
    x.fillStyle = 'rgba(11,7,26,0.75)';
    x.fill();
    x.strokeStyle = rgba('#FFD65A', 0.6);
    x.lineWidth = 1;
    x.stroke();
    x.fillStyle = '#FFD65A';
    x.font = 'bold 11px sans-serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.shadowColor = '#FF69BB';
    x.shadowBlur = 8;
    x.fillText('PERFECT', 256, 283);
    x.shadowBlur = 0;
    x.restore();

    end(x);
  }

  scenes.voltage = voltage;
  scenes.sunset = sunset;
  scenes.beat = beat;

  function eBlockshift(x, cx, cy, r, col, acc) {
    x.save();
    x.translate(cx, cy);
    x.rotate(-0.14);
    glow(x, 0, 0, r * 1.8, acc, 0.3);
    const s = r * 0.56;
    const cells = [[0, 0, acc], [1, 0, '#9168FF'], [1, 1, acc], [2, 1, '#9168FF']];
    for (const cell of cells) {
      bevelCell(x, cell[0] * s - s * 1.5, cell[1] * s - s, s, cell[2], 1.2);
    }
    x.restore();
  }

  function eMidmaze(x, cx, cy, r, col, acc) {
    x.save();
    glow(x, cx, cy, r * 1.8, '#FFD84A', 0.3);
    x.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const a0 = i * (Math.PI * 2 / 3) + 0.22;
      const a1 = a0 + (Math.PI * 2 / 3) - 0.44;
      x.strokeStyle = 'rgba(52,78,255,0.35)';
      x.lineWidth = 5;
      x.beginPath();
      x.arc(cx, cy, r * 0.94, a0, a1);
      x.stroke();
      x.strokeStyle = '#344EFF';
      x.lineWidth = 2.6;
      x.beginPath();
      x.arc(cx, cy, r * 0.94, a0, a1);
      x.stroke();
      x.strokeStyle = '#7893FF';
      x.lineWidth = 1;
      x.beginPath();
      x.arc(cx, cy, r * 0.94, a0, a1);
      x.stroke();
    }
    x.strokeStyle = '#FFD84A';
    x.lineWidth = 2;
    const rays = [-Math.PI * 0.78, -Math.PI / 2, -Math.PI * 0.22];
    for (const a of rays) {
      x.beginPath();
      x.moveTo(cx + Math.cos(a) * r * 0.42, cy - 2 + Math.sin(a) * r * 0.42);
      x.lineTo(cx + Math.cos(a) * r * 0.78, cy - 2 + Math.sin(a) * r * 0.78);
      x.stroke();
    }
    glow(x, cx, cy + 2, r * 0.8, '#FFD84A', 0.55);
    x.strokeStyle = '#FFD84A';
    x.lineWidth = 1.6;
    x.beginPath();
    x.arc(cx, cy - 7, 3.5, Math.PI, 0);
    x.stroke();
    rr(x, cx - 6, cy - 5, 12, 15, 3);
    x.fillStyle = '#FFD84A';
    x.fill();
    rr(x, cx - 3.2, cy - 2.2, 6.4, 9.4, 1.6);
    x.fillStyle = '#FFF6CC';
    x.fill();
    x.restore();
  }

  function eNova(x, cx, cy, r, col, acc) {
    x.save();
    glow(x, cx, cy, r * 1.8, acc, 0.28);
    x.lineCap = 'round';
    x.strokeStyle = 'rgba(102,255,224,0.3)';
    x.lineWidth = 5;
    x.beginPath();
    x.ellipse(cx, cy, r * 0.95, r * 0.55, -0.35, 0.35, Math.PI * 1.82);
    x.stroke();
    x.strokeStyle = '#66FFE0';
    x.lineWidth = 2;
    x.beginPath();
    x.ellipse(cx, cy, r * 0.95, r * 0.55, -0.35, 0.35, Math.PI * 1.82);
    x.stroke();
    x.translate(cx, cy);
    x.rotate(-0.5);
    x.fillStyle = rgba('#66FFE0', 0.75);
    poly(x, [[-r * 0.35, -r * 0.16], [-r * 0.85, 0], [-r * 0.35, r * 0.16]]);
    x.fill();
    x.fillStyle = '#0B2230';
    x.strokeStyle = '#E0FFFF';
    x.lineWidth = 1.8;
    poly(x, [[-r * 0.1, -r * 0.16], [-r * 0.5, -r * 0.62], [-r * 0.66, -r * 0.52], [-r * 0.36, -r * 0.12]]);
    x.fill();
    x.stroke();
    poly(x, [[-r * 0.1, r * 0.16], [-r * 0.5, r * 0.62], [-r * 0.66, r * 0.52], [-r * 0.36, r * 0.12]]);
    x.fill();
    x.stroke();
    poly(x, [[r * 0.82, 0], [r * 0.28, -r * 0.2], [-r * 0.42, -r * 0.2], [-r * 0.56, 0], [-r * 0.42, r * 0.2], [r * 0.28, r * 0.2]]);
    x.fillStyle = '#0B2230';
    x.fill();
    x.strokeStyle = '#E0FFFF';
    x.lineWidth = 1.8;
    x.stroke();
    x.fillStyle = '#66FFE0';
    poly(x, [[r * 0.34, 0], [r * 0.1, -r * 0.09], [r * 0.1, r * 0.09]]);
    x.fill();
    x.restore();
  }

  function eVoltage(x, cx, cy, r, col, acc) {
    x.save();
    glow(x, cx, cy, r * 1.8, '#FFCF59', 0.3);
    const bolt = (dir) => {
      x.save();
      x.translate(cx, cy);
      x.scale(dir, 1);
      x.fillStyle = '#FFCF59';
      poly(x, [
        [r * 0.56, -r * 0.95],
        [r * 0.98, -r * 0.3],
        [r * 0.72, -r * 0.22],
        [r * 0.98, r * 0.42],
        [r * 0.6, r * 0.08],
        [r * 0.74, -r * 0.38],
        [r * 0.52, -r * 0.46]
      ]);
      x.fill();
      x.restore();
    };
    bolt(1);
    bolt(-1);
    const bg = x.createRadialGradient(cx - r * 0.22, cy - r * 0.24, r * 0.08, cx, cy, r * 0.52);
    bg.addColorStop(0, '#FFFFFF');
    bg.addColorStop(0.45, '#D9D0E8');
    bg.addColorStop(1, '#6C5C88');
    x.fillStyle = bg;
    x.beginPath();
    x.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
    x.fill();
    x.strokeStyle = 'rgba(20,12,40,0.7)';
    x.lineWidth = 1.6;
    x.stroke();
    x.fillStyle = 'rgba(255,255,255,0.85)';
    x.beginPath();
    x.arc(cx - r * 0.18, cy - r * 0.2, r * 0.13, 0, Math.PI * 2);
    x.fill();
    x.strokeStyle = '#F54388';
    x.lineWidth = 1.4;
    x.globalAlpha = 0.55;
    x.beginPath();
    x.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
    x.stroke();
    x.globalAlpha = 1;
    x.restore();
  }

  function eSunset(x, cx, cy, r, col, acc) {
    x.save();
    glow(x, cx, cy, r * 1.8, '#FFE384', 0.3);
    const horizon = cy + r * 0.22;
    x.save();
    x.beginPath();
    x.arc(cx, horizon, r * 0.72, Math.PI, 0);
    x.closePath();
    const sg = x.createLinearGradient(0, horizon - r * 0.72, 0, horizon);
    sg.addColorStop(0, '#FFF1A8');
    sg.addColorStop(1, '#FFB45E');
    x.fillStyle = sg;
    x.fill();
    x.strokeStyle = 'rgba(30,12,52,0.55)';
    x.lineWidth = 1.8;
    for (let i = 1; i <= 3; i++) {
      const sy = horizon - r * 0.72 + i * (r * 0.72 / 4);
      x.beginPath();
      x.moveTo(cx - r * 0.7, sy);
      x.lineTo(cx + r * 0.7, sy);
      x.stroke();
    }
    x.restore();
    const topY = horizon - r * 0.1;
    const botY = cy + r * 0.86;
    x.fillStyle = acc;
    poly(x, [[cx - r * 0.09, topY], [cx + r * 0.09, topY], [cx + r * 0.62, botY], [cx - r * 0.62, botY]]);
    x.fill();
    x.strokeStyle = 'rgba(255,255,255,0.85)';
    x.lineWidth = 1.6;
    x.setLineDash([r * 0.16, r * 0.14]);
    x.beginPath();
    x.moveTo(cx, topY + r * 0.06);
    x.lineTo(cx, botY);
    x.stroke();
    x.setLineDash([]);
    x.restore();
  }

  function eBeat(x, cx, cy, r, col, acc) {
    x.save();
    glow(x, cx, cy, r * 1.8, '#FF69BB', 0.28);
    const bars = [
      { h: 0.72, c: '#48E4FF' },
      { h: 1.0, c: '#A779FF' },
      { h: 0.62, c: '#FF69BB' },
      { h: 0.84, c: '#FFD65A' }
    ];
    const bw = r * 0.26;
    x.save();
    x.translate(cx, cy);
    x.transform(1, 0, -0.28, 1, 0, 0);
    for (let i = 0; i < 4; i++) {
      const bx = (i - 1.5) * (bw + r * 0.08) - bw / 2;
      const h = r * 1.55 * bars[i].h;
      rr(x, bx, -h / 2, bw, h, bw * 0.32);
      x.fillStyle = bars[i].c;
      x.fill();
      x.fillStyle = 'rgba(255,255,255,0.4)';
      rr(x, bx + bw * 0.22, -h / 2 + bw * 0.3, bw * 0.24, h - bw * 0.6, bw * 0.12);
      x.fill();
    }
    x.restore();
    x.save();
    x.lineCap = 'round';
    x.beginPath();
    for (let i = 0; i <= 32; i++) {
      const t = i / 32;
      const px = cx - r * 0.96 + t * r * 1.92;
      const py = cy + Math.sin(t * Math.PI * 3) * r * 0.24;
      if (i === 0) x.moveTo(px, py);
      else x.lineTo(px, py);
    }
    x.strokeStyle = 'rgba(255,105,187,0.35)';
    x.lineWidth = 5;
    x.stroke();
    x.strokeStyle = 'rgba(255,255,255,0.85)';
    x.lineWidth = 1.8;
    x.stroke();
    x.restore();
    x.restore();
  }

  const emblems = Object.freeze({
    blockshift: eBlockshift,
    midmaze: eMidmaze,
    nova: eNova,
    voltage: eVoltage,
    sunset: eSunset,
    beat: eBeat
  });

  let audioCtx = null;
  let masterGain = null;
  let activeBus = null;
  let activeSrcs = [];
  let lastFire = -Infinity;
  let lastNearId = null;
  let unlocked = false;

  function envGain(g, t, attack, decay, peak) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  function tone(ctx, bus, srcs, type, freq, t, dur, peak, attack, sweepTo, filterHz, detune) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    if (detune) osc.detune.value = detune;
    const atk = attack == null ? 0.01 : attack;
    osc.frequency.setValueAtTime(Math.max(1, freq), t);
    if (sweepTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, sweepTo), t + dur);
    envGain(g, t, atk, dur, peak);
    if (filterHz) {
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(filterHz, t);
      osc.connect(flt);
      flt.connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(bus);
    osc.start(t);
    osc.stop(t + atk + dur + 0.06);
    srcs.push(osc);
    return osc;
  }

  function noiseBurst(ctx, bus, srcs, t, dur, peak, filterType, freq, q) {
    const len = Math.max(1, Math.floor(ctx.sampleRate * Math.max(0.02, dur)));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const flt = ctx.createBiquadFilter();
    flt.type = filterType || 'highpass';
    flt.frequency.value = freq || 6000;
    if (q) flt.Q.value = q;
    const g = ctx.createGain();
    envGain(g, t, 0.003, dur, peak);
    src.connect(flt);
    flt.connect(g);
    g.connect(bus);
    src.start(t);
    src.stop(t + dur + 0.06);
    srcs.push(src);
  }

  function sigBlockshift(ctx, bus, t0, srcs) {
    const notes = [587.33, 698.46, 880, 1046.5];
    for (let i = 0; i < notes.length; i++) {
      const t = t0 + i * 0.085;
      tone(ctx, bus, srcs, 'triangle', notes[i], t, 0.36, 0.4, 0.008);
      tone(ctx, bus, srcs, 'sine', notes[i] * 2, t, 0.2, 0.13, 0.004);
    }
  }

  function sigMidmaze(ctx, bus, t0, srcs) {
    tone(ctx, bus, srcs, 'triangle', 523.25, t0, 0.075, 0.34, 0.006, 783.99);
    tone(ctx, bus, srcs, 'triangle', 783.99, t0 + 0.115, 0.085, 0.34, 0.006, 622.25);
    tone(ctx, bus, srcs, 'sine', 1046.5, t0 + 0.27, 0.42, 0.24, 0.01);
    tone(ctx, bus, srcs, 'sine', 1244.51, t0 + 0.285, 0.38, 0.16, 0.01);
  }

  function sigNova(ctx, bus, t0, srcs) {
    tone(ctx, bus, srcs, 'sine', 62, t0, 0.46, 0.75, 0.03, 40);
    tone(ctx, bus, srcs, 'sine', 58, t0 + 0.16, 0.34, 0.45, 0.03, 36);
    tone(ctx, bus, srcs, 'sawtooth', 1900, t0 + 0.46, 0.34, 0.26, 0.01, 210, 1300);
    tone(ctx, bus, srcs, 'sine', 950, t0 + 0.46, 0.34, 0.12, 0.01, 120);
  }

  function sigVoltage(ctx, bus, t0, srcs) {
    noiseBurst(ctx, bus, srcs, t0, 0.045, 0.34, 'highpass', 2200);
    tone(ctx, bus, srcs, 'square', 260, t0, 0.05, 0.3, 0.003, 90, 900);
    tone(ctx, bus, srcs, 'triangle', 987.77, t0 + 0.09, 0.32, 0.3, 0.005);
    tone(ctx, bus, srcs, 'sine', 1975.53, t0 + 0.09, 0.2, 0.1, 0.004);
    tone(ctx, bus, srcs, 'triangle', 1318.51, t0 + 0.19, 0.34, 0.28, 0.005);
    tone(ctx, bus, srcs, 'sine', 2637.02, t0 + 0.19, 0.2, 0.09, 0.004);
  }

  function sigSunset(ctx, bus, t0, srcs) {
    const rev = ctx.createOscillator();
    const rg = ctx.createGain();
    const rf = ctx.createBiquadFilter();
    rev.type = 'sawtooth';
    rf.type = 'lowpass';
    rf.frequency.setValueAtTime(520, t0);
    rf.frequency.exponentialRampToValueAtTime(1500, t0 + 0.3);
    rev.frequency.setValueAtTime(82, t0);
    rev.frequency.exponentialRampToValueAtTime(236, t0 + 0.28);
    rev.frequency.exponentialRampToValueAtTime(178, t0 + 0.42);
    envGain(rg, t0, 0.04, 0.42, 0.32);
    rev.connect(rf);
    rf.connect(rg);
    rg.connect(bus);
    rev.start(t0);
    rev.stop(t0 + 0.54);
    srcs.push(rev);
    const chord = [220, 277.18, 329.63, 440];
    for (let i = 0; i < chord.length; i++) {
      tone(ctx, bus, srcs, 'triangle', chord[i], t0 + 0.34, 0.42, 0.16, 0.01);
    }
  }

  function sigBeat(ctx, bus, t0, srcs) {
    const step = 60 / 132 / 4;
    for (let i = 0; i < 4; i++) {
      noiseBurst(ctx, bus, srcs, t0 + i * step, 0.032, i % 2 === 0 ? 0.26 : 0.16, 'highpass', 7600);
    }
    const spark = [783.99, 987.77, 1174.66];
    const base = t0 + 4 * step;
    for (let i = 0; i < spark.length; i++) {
      tone(ctx, bus, srcs, 'triangle', spark[i], base + i * 0.02, 0.34, 0.16, 0.006);
      tone(ctx, bus, srcs, 'sine', spark[i] * 2, base + i * 0.02, 0.18, 0.07, 0.004);
    }
  }

  const SIGS = {
    blockshift: sigBlockshift,
    midmaze: sigMidmaze,
    nova: sigNova,
    voltage: sigVoltage,
    sunset: sigSunset,
    beat: sigBeat
  };

  function stopActive() {
    const bus = activeBus;
    const srcs = activeSrcs;
    activeBus = null;
    activeSrcs = [];
    if (!bus) return;
    try {
      if (audioCtx) {
        const t = audioCtx.currentTime;
        try { bus.gain.cancelScheduledValues(t); } catch (e1) {}
        bus.gain.setValueAtTime(0.0001, t);
      }
    } catch (e2) {}
    for (const s of srcs) {
      try { s.stop(); } catch (e3) {}
    }
    setTimeout(() => {
      try { bus.disconnect(); } catch (e4) {}
    }, 80);
  }

  function unlockAudio() {
    unlocked = true;
    if (typeof window === 'undefined') return;
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        audioCtx = new AC();
        masterGain = audioCtx.createGain();
        masterGain.gain.value = 0.1;
        masterGain.connect(audioCtx.destination);
      }
      if (audioCtx.state === 'suspended' && audioCtx.resume) {
        const p = audioCtx.resume();
        if (p && p.catch) p.catch(() => {});
      }
    } catch (e) {
      audioCtx = null;
      masterGain = null;
    }
  }

  function armGestureGate() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const onGesture = () => {
      window.removeEventListener('pointerdown', onGesture, true);
      window.removeEventListener('keydown', onGesture, true);
      unlockAudio();
    };
    window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
    window.addEventListener('keydown', onGesture, { capture: true, passive: true });
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopActive();
    });
  }
  armGestureGate();

  function attract(nearId, isPlaying, clockSec) {
    const nowClock = typeof clockSec === 'number' && isFinite(clockSec) ? clockSec : Date.now() / 1000;
    const hidden = typeof document !== 'undefined' && !!document.hidden;
    if (!unlocked || !audioCtx || !masterGain || isPlaying || hidden || nearId == null) {
      if (activeBus) stopActive();
      return false;
    }
    const sig = SIGS[nearId];
    if (!sig) {
      if (activeBus) stopActive();
      return false;
    }
    if (nearId !== lastNearId) {
      lastNearId = nearId;
      lastFire = -Infinity;
    }
    if (nowClock < lastFire) lastFire = -Infinity;
    if (nowClock - lastFire < 10) return false;
    if (audioCtx.state === 'suspended') {
      try {
        const p = audioCtx.resume();
        if (p && p.catch) p.catch(() => {});
      } catch (e) {
        return false;
      }
    }
    if (audioCtx.state !== 'running') return false;
    if (activeBus) stopActive();
    const bus = audioCtx.createGain();
    bus.gain.value = 1;
    bus.connect(masterGain);
    const srcs = [];
    try {
      sig(audioCtx, bus, audioCtx.currentTime + 0.02, srcs);
    } catch (e) {
      try { bus.disconnect(); } catch (e2) {}
      return false;
    }
    activeBus = bus;
    activeSrcs = srcs;
    lastFire = nowClock;
    return true;
  }

  return Object.freeze({
    scenes: Object.freeze(scenes),
    emblems: Object.freeze(emblems),
    attract: attract
  });
})();
