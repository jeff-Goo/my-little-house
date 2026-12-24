/* Small things friends do together: popcorn constellation in the cinema,
   remote piano notes, petting Tuanzi, and a local-only group postcard.
   Classic script, bare-VM safe. Remote text only ever goes through textContent / fillText. */
(() => {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;

  const CINEMA = '影院';
  const CONSTELLATION_WINDOW_MS = 4000, CONSTELLATION_COOLDOWN_MS = 8000;
  const ICONS = new Set(['👋', '👏', '❤️', '🍿', '😄']);

  let recentEmotes = [];          // { peerId, icon, at }
  let lastConstellation = 0;
  let layers = [];                // DOM nodes we own, removed on reset()
  let timers = [];
  let capturePending = false;

  const now = () => Date.now();
  const hasDom = () => typeof document !== 'undefined' && !!document.body && typeof document.createElement === 'function';
  const clean = (v, max) => {
    const p = root.houseNetProtocol;
    if (p && p.sanitizeText) return p.sanitizeText(v, max);
    return String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
  };
  const cleanShirt = v => (/^#[0-9a-f]{6}$/i.test(v) ? String(v).toLowerCase() : '#e52521');
  const localRoom = () => {
    if (typeof currentRoomName === 'function') { try { return currentRoomName(); } catch {} }
    return typeof scene !== 'undefined' && scene ? scene : '大厅';
  };
  const later = (fn, ms) => {
    if (typeof setTimeout !== 'function') return;
    const t = setTimeout(() => { timers = timers.filter(x => x !== t); fn(); }, ms);
    timers.push(t);
  };
  const reducedMotion = () => {
    try { return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch { return false; }
  };

  function overlay() {
    if (!hasDom()) return null;
    let box = document.getElementById('mpOverlay');
    if (!box) {
      box = document.createElement('div');
      box.id = 'mpOverlay';
      document.body.appendChild(box);
    }
    return box;
  }

  function layer(className, ttl) {
    const parent = overlay();
    if (!parent) return null;
    const node = document.createElement('div');
    node.className = className;
    parent.appendChild(node);
    layers.push(node);
    later(() => { node.remove(); layers = layers.filter(n => n !== node); }, ttl);
    return node;
  }

  function sparkle(node, icon, i, n) {
    const s = document.createElement('span');
    s.textContent = icon;
    const reduce = reducedMotion();
    s.style.left = `${(8 + (84 * (i + 0.5)) / n + (Math.random() - 0.5) * 6).toFixed(1)}%`;
    s.style.top = `${(18 + Math.random() * 46).toFixed(1)}%`;
    s.style.animationDelay = reduce ? '0s' : `${(i * 0.06).toFixed(2)}s`;
    s.style.fontSize = `${(22 + Math.random() * 18).toFixed(0)}px`;
    node.appendChild(s);
  }

  // ------------------------------------------------------------ popcorn constellation

  function onEmote(event) {
    if (!event || typeof event.peerId !== 'string') return false;
    const icon = ICONS.has(event.icon) ? event.icon : '🍿';
    const room = typeof event.room === 'string' ? event.room : '';
    if (room !== CINEMA) return false;
    const t = now();
    recentEmotes = recentEmotes.filter(e => t - e.at < CONSTELLATION_WINDOW_MS);
    recentEmotes.push({ peerId: event.peerId, icon, at: t });
    const distinct = new Set(recentEmotes.map(e => e.peerId));
    if (distinct.size < 2 || t - lastConstellation < CONSTELLATION_COOLDOWN_MS) return false;
    lastConstellation = t;
    const icons = recentEmotes.map(e => e.icon);
    recentEmotes = [];
    if (localRoom() !== CINEMA) return true;
    const node = layer('mp-constellation', 3600);
    if (!node) return true;
    const n = 14;
    for (let i = 0; i < n; i++) sparkle(node, i % 3 === 0 ? '✨' : icons[i % icons.length], i, n);
    const label = document.createElement('div');
    label.className = 'mp-constellation-label';
    label.textContent = `🍿 爆米花星座！${distinct.size} 位朋友一起欢呼`;
    node.appendChild(label);
    return true;
  }

  // ------------------------------------------------------------ piano duet

  function onPianoNote(event) {
    if (!event || !Number.isInteger(event.key) || event.key < -12 || event.key > 24) return false;
    const studio = typeof pianoStudio !== 'undefined' ? pianoStudio : root.pianoStudio;
    if (!studio || typeof studio.playRemoteNote !== 'function') return false;
    if (localRoom() !== '音乐室') return false;      // only friends in the music room hear the duet
    const vel = Number.isFinite(event.vel) ? Math.max(0.1, Math.min(1, event.vel)) : 0.9;
    try {
      return studio.playRemoteNote(event.key, cleanShirt(event.shirt), clean(event.name, 24) || '朋友', vel) !== false;
    } catch { return false; }
  }

  // ------------------------------------------------------------ Tuanzi

  function onPetCat(event) {
    if (!event || typeof event.room !== 'string') return false;
    if (event.room !== localRoom()) return false;
    const name = clean(event.name, 24) || '朋友';
    const node = layer('mp-petcat', 2600);
    if (!node) return true;
    for (let i = 0; i < 5; i++) sparkle(node, i % 2 ? '💗' : '♡', i, 5);
    const label = document.createElement('div');
    label.className = 'mp-petcat-label';
    label.textContent = `🐱 ${name} 摸了摸团子 · 呼噜呼噜～`;
    node.appendChild(label);
    return true;
  }

  // ------------------------------------------------------------ postcard

  function formatDate(d) {
    const pad = v => String(v).padStart(2, '0');
    return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function fitText(c, text, maxWidth) {
    let s = String(text);
    if (c.measureText(s).width <= maxWidth) return s;
    while (s.length > 1 && c.measureText(s + '…').width > maxWidth) s = s.slice(0, -1);
    return s + '…';
  }

  function compose(source, info) {
    const W = 1600, H = 1200, PAD = 64, PHOTO_H = 860;
    const card = document.createElement('canvas');
    card.width = W;
    card.height = H;
    const c = card.getContext('2d');
    if (!c) return null;
    // Warm paper.
    const paper = c.createLinearGradient(0, 0, W, H);
    paper.addColorStop(0, '#fff4df');
    paper.addColorStop(1, '#f6dfbd');
    c.fillStyle = paper;
    c.fillRect(0, 0, W, H);
    // Stitched storybook border.
    c.strokeStyle = '#b8643c';
    c.lineWidth = 10;
    roundRect(c, 18, 18, W - 36, H - 36, 36);
    c.stroke();
    c.setLineDash([18, 12]);
    c.lineWidth = 3;
    c.strokeStyle = '#d99a5b';
    roundRect(c, 38, 38, W - 76, H - 76, 26);
    c.stroke();
    c.setLineDash([]);
    // Corner stars.
    c.fillStyle = '#e2a33a';
    c.font = '44px serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const [x, y] of [[62, 62], [W - 62, 62], [62, H - 62], [W - 62, H - 62]]) c.fillText('★', x, y);
    // Photo, cover-fit into the frame.
    const px = PAD + 20, py = PAD + 20, pw = W - 2 * (PAD + 20), ph = PHOTO_H - 40;
    c.save();
    roundRect(c, px, py, pw, ph, 18);
    c.clip();
    c.fillStyle = '#2a1f2e';
    c.fillRect(px, py, pw, ph);
    if (source && source.width > 0 && source.height > 0) {
      const scale = Math.max(pw / source.width, ph / source.height);
      const sw = pw / scale, sh = ph / scale;
      const sx = (source.width - sw) / 2, sy = (source.height - sh) / 2;
      try { c.drawImage(source, sx, sy, sw, sh, px, py, pw, ph); } catch { /* tainted or lost context */ }
    }
    c.restore();
    c.lineWidth = 8;
    c.strokeStyle = '#fffaf0';
    roundRect(c, px, py, pw, ph, 18);
    c.stroke();
    // Captions.
    const font = 'PingFang SC, Hiragino Sans GB, Microsoft YaHei, sans-serif';
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.fillStyle = '#6b3424';
    c.font = `bold 54px ${font}`;
    const y0 = PHOTO_H + 70;
    c.fillText(fitText(c, `📮 ${info.room} · 一起的时光`, W - 2 * PAD - 380), PAD + 20, y0);
    c.textAlign = 'right';
    c.font = `36px ${font}`;
    c.fillStyle = '#9a5a3a';
    c.fillText(info.date, W - PAD - 20, y0);
    c.textAlign = 'left';
    c.font = `38px ${font}`;
    c.fillStyle = '#5a3a2e';
    const names = info.peers.length ? info.peers.join('、') : '我';
    c.fillText(fitText(c, `👫 ${names}`, W - 2 * PAD - 40), PAD + 20, y0 + 70);
    if (info.movieTitle) {
      c.fillStyle = '#8c373c';
      c.fillText(fitText(c, `🎬 正在看《${info.movieTitle}》`, W - 2 * PAD - 40), PAD + 20, y0 + 130);
    }
    c.textAlign = 'right';
    c.font = `26px ${font}`;
    c.fillStyle = '#b0846a';
    c.fillText('团子与星光小屋 · 只保存在你的电脑里', W - PAD - 20, H - PAD + 4);
    return card;
  }

  const activeUrls = new Set();
  function download(card, stamp) {
    const name = `合影-${stamp}.png`;
    const save = blob => {
      if (!blob || typeof URL === 'undefined' || !URL.createObjectURL) return;
      const url = URL.createObjectURL(blob);
      activeUrls.add(url);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      later(() => {
        activeUrls.delete(url);
        try { URL.revokeObjectURL(url); } catch {}
      }, 4000);
    };
    if (card.toBlob) card.toBlob(save, 'image/png');
    else {
      try {
        const a = document.createElement('a');
        a.href = card.toDataURL('image/png');
        a.download = name;
        a.click();
      } catch {}
    }
  }

  // Grab the WebGL canvas inside the render frame (before the buffer is cleared),
  // composite a postcard, and download it. Nothing is uploaded anywhere.
  function capturePostcard(options) {
    if (!hasDom() || capturePending) return false;
    const o = options && typeof options === 'object' ? options : {};
    const d = new Date();
    const info = {
      room: clean(o.room || localRoom(), 24) || '小屋',
      peers: (Array.isArray(o.peers) ? o.peers : []).map(n => clean(n, 24)).filter(Boolean).slice(0, 8),
      movieTitle: clean(o.movieTitle, 60),
      date: formatDate(d),
    };
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
    capturePending = true;
    let done = false;
    const finish = source => {
      if (done) return;
      done = true;
      capturePending = false;
      let snap = null;
      // Copy right away: the WebGL buffer is only valid inside this frame.
      if (source && source.width > 0 && source.height > 0) {
        snap = document.createElement('canvas');
        snap.width = source.width;
        snap.height = source.height;
        try { snap.getContext('2d').drawImage(source, 0, 0); } catch { snap = null; }
      }
      const card = compose(snap, info);
      if (card) download(card, stamp);
    };
    root.__housePostFrame = finish;
    // No render loop (paused game, hidden tab)? Fall back to whatever the canvas holds.
    later(() => {
      if (done) return;
      if (root.__housePostFrame === finish) root.__housePostFrame = null;
      finish(typeof canvas !== 'undefined' && canvas && canvas.width ? canvas : document.querySelector('canvas'));
    }, 1200);
    return true;
  }

  function reset() {
    timers.forEach(t => clearTimeout(t));
    timers = [];
    for (const url of activeUrls) { try { URL.revokeObjectURL(url); } catch {} }
    activeUrls.clear();
    layers.forEach(n => n.remove());
    layers = [];
    recentEmotes = [];
    lastConstellation = 0;
    capturePending = false;
    if (typeof root.__housePostFrame === 'function') root.__housePostFrame = null;
  }

  root.houseCoop = Object.freeze({ onEmote, onPianoNote, onPetCat, capturePostcard, reset });
})();
