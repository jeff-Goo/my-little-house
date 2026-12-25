/* Remote players: 3D avatars plus screen-space name / chat / emote bubbles.
   Classic script, bare-VM safe. All remote strings go through textContent. */
(() => {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;

  // 20 Hz updates over the internet arrive 60–120 ms uneven: ease a little longer and coast further.
  const LERP_MS = 80, AHEAD_MS = 110, MAX_SPEED = .007, CHAT_MS = 5000, EMOTE_MS = 3200;
  const SKIN = '#ffc796', PANTS = '#2447c9', SHOE = '#6b3a12', HAIR = '#ffd23f';

  const peers = new Map();

  const now = () => Date.now();
  const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);
  const cleanText = (v, max) => {
    const p = root.houseNetProtocol;
    if (p && p.sanitizeText) return p.sanitizeText(v, max);
    return String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
  };
  const cleanShirt = v => {
    const p = root.houseNetProtocol;
    if (p && p.sanitizeShirt) return p.sanitizeShirt(v);
    return /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : '#e52521';
  };

  function upsertPeer(data) {
    if (!data || typeof data.peerId !== 'string') return;
    let peer = peers.get(data.peerId);
    const fresh = !peer;
    if (fresh) {
      peer = { peerId: data.peerId, name: '', shirt: '#e52521', role: 'guest', room: '', sub: -1,
        x: 0, z: 0, lv: 0, yaw: 0, moving: false, seatId: null, walk: 0, ps: 0, pn: 0, blend: 0, punch: 0,
        from: { x: 0, z: 0, y: 0, yaw: 0 }, y: 0, receivedAt: 0, radio: false,
        chat: '', chatUntil: 0, emote: '', emoteUntil: 0, el: null,
        mic: false, speaking: false, sharing: false, boombox: false, hat: 0 };
      peers.set(data.peerId, peer);
    }
    if (data.name !== undefined) peer.name = cleanText(data.name, 24);
    if (data.shirt !== undefined) peer.shirt = cleanShirt(data.shirt);
    if (data.role !== undefined) peer.role = data.role === 'host' ? 'host' : 'guest';
    if (data.seatId !== undefined) peer.seatId = data.seatId || null;
    if (fresh) {
      if (typeof data.room === 'string') peer.room = data.room;
      peer.sub = cleanSub(data.sub);
      peer.x = peer.from.x = num(data.x, 0);
      peer.z = peer.from.z = num(data.z, 0);
      peer.yaw = peer.from.yaw = num(data.yaw, 0);
      peer.y = peer.from.y = cleanY(data.y);
      peer.mic = !!data.mic;
      peer.radio = !!data.radio;
      peer.boombox = data.boombox === true;
      peer.lv = cleanLv(data.lv);
      peer.moving = !!data.moving;
      peer.ps = cleanPs(data.ps);
      peer.blend = peer.ps;
      peer.hat = cleanHat(data.hat);
    } else if (data.room !== undefined || data.x !== undefined) {
      applyPresence(data);
    }
  }

  // Which album a peer stands in inside 照片厅 (-1: the hallway or any other room).
  function cleanSub(v) {
    return Number.isInteger(v) && v >= -1 && v <= 19 ? v : -1;
  }
  // Which floor of the hall a peer stands on (0: ground floor / town, 1: upper gallery).
  const cleanLv = v => (v === 1 ? 1 : 0);
  // Jump height above the floor.
  const cleanY = v => Math.max(0, Math.min(8, num(v, 0)));
  const AIR = 0.08;
  const NEVER = () => root.houseNetProtocol?.NEVER_SHARED || [];

  const cleanPs = v => (v === 1 || v === 2 ? v : 0);
  const PUNCH_S = 0.36;
  const cleanHat = v => (Number.isInteger(v) && v > 0 ? Math.min(4, v) : 0);

  // Ground height under a peer: only the two-storey hall has stairs, a gallery and an outdoor ramp.
  function groundY(peer, x, z) {
    if (peer.room !== '大厅') return 0;
    const L = root.houseLevels || (typeof houseLevels !== 'undefined' ? houseLevels : null);
    if (!L || !L.floorY) return 0;
    const y = L.floorY(x, z, peer.lv === 1 ? 1 : 0);
    return Number.isFinite(y) ? y : 0;
  }

  // Album rooms reuse the same coordinates, so only peers in the same album are visible.
  const sameSpace = (peer, roomName, sub) => !!peer.room && peer.room === roomName
    && (roomName !== '照片厅' || (peer.sub ?? -1) === sub);

  // Which peers are on screen from here, and where their room sits relative to the drawn one.
  // Returns peer => { x, y, z } offset, or null when the peer cannot be seen.
  const HERE = Object.freeze({ x: 0, y: 0, z: 0 });
  function viewFrom(roomName, sub) {
    const wings = root.houseWings;
    const album = roomName === '照片厅' && sub >= 0;          // inside an album: that album only
    const shown = !album && wings?.visibleRooms ? wings.visibleRooms() : null;
    const origin = shown && wings.roomOrigin(roomName);
    return peer => {
      if (sameSpace(peer, roomName, sub)) return HERE;
      if (!origin || !peer.room || peer.room === roomName || !shown.includes(peer.room)) return null;
      if (NEVER().includes(peer.room) || (peer.room === '照片厅' && (peer.sub ?? -1) !== -1)) return null;
      const to = wings.roomOrigin(peer.room);
      return to && { x: to.x - origin.x, y: to.y - origin.y, z: to.z - origin.z };
    };
  }

  function removeElement(peer) {
    if (peer.el) peer.el.box.remove();
    peer.el = null;
  }

  function removePeer(peerId) {
    const peer = peers.get(peerId);
    if (!peer) return;
    removeElement(peer);
    peers.delete(peerId);
  }

  function clear() {
    for (const peer of peers.values()) removeElement(peer);
    peers.clear();
  }

  function syncPeers(list) {
    clear();
    if (Array.isArray(list)) list.forEach(upsertPeer);
  }

  // Interpolated pose at time t, from the last two presence targets.
  function pose(peer, t) {
    const k = Math.max(0, Math.min(1, (t - peer.receivedAt) / LERP_MS));
    let turn = (peer.yaw - peer.from.yaw) % (Math.PI * 2);
    if (turn > Math.PI) turn -= Math.PI * 2;
    if (turn < -Math.PI) turn += Math.PI * 2;
    // A walking friend whose next update is a little late keeps going, briefly and at walking pace.
    const ahead = peer.moving ? Math.max(0, Math.min(AHEAD_MS, t - peer.receivedAt - LERP_MS)) : 0;
    return {
      x: peer.from.x + (peer.x - peer.from.x) * k + (peer.vx || 0) * ahead,
      z: peer.from.z + (peer.z - peer.from.z) * k + (peer.vz || 0) * ahead,
      y: (peer.from.y || 0) + ((peer.y || 0) - (peer.from.y || 0)) * k,
      yaw: peer.from.yaw + turn * k,
    };
  }

  function applyPresence(msg) {
    const peer = msg && peers.get(msg.peerId);
    if (!peer) return;
    const t = now();
    const current = pose(peer, t);
    const room = typeof msg.room === 'string' ? msg.room : peer.room;
    const x = num(msg.x, peer.x), z = num(msg.z, peer.z), yaw = num(msg.yaw, peer.yaw);
    const sub = msg.sub !== undefined ? cleanSub(msg.sub) : (room !== peer.room ? -1 : peer.sub);
    const lv = msg.lv !== undefined ? cleanLv(msg.lv) : (room !== peer.room ? 0 : peer.lv);
    // Do not glide across rooms, albums, floors or long jumps (doors, teleports).
    const snap = room !== peer.room || sub !== peer.sub || lv !== peer.lv
      || Math.hypot(x - current.x, z - current.z) > 4;
    const y = msg.y !== undefined ? cleanY(msg.y) : (room !== peer.room ? 0 : peer.y);
    peer.from = snap ? { x, z, y, yaw } : current;
    // Metres per millisecond between the last two targets, capped; none across a jump or after a pause.
    const gap = t - peer.receivedAt;
    let vx = snap || !(gap > 0 && gap < 250) ? 0 : (x - peer.x) / gap, vz = snap || !(gap > 0 && gap < 250) ? 0 : (z - peer.z) / gap;
    const speed = Math.hypot(vx, vz);
    if (speed > MAX_SPEED) { vx *= MAX_SPEED / speed; vz *= MAX_SPEED / speed; }
    Object.assign(peer, { vx, vz });
    Object.assign(peer, { room, sub, lv, x, y, z, yaw, receivedAt: t });
    if (msg.moving !== undefined) peer.moving = !!msg.moving;
    if (msg.seatId !== undefined) peer.seatId = msg.seatId || null;
    if (msg.ps !== undefined) peer.ps = cleanPs(msg.ps);
    peer.hat = cleanHat(msg.hat);      // presence omits it when there is no outfit
    // A punch plays once, when the flag comes on.
    const pn = msg.pn === 1 ? 1 : 0;
    if (pn && !peer.pn) peer.punch = PUNCH_S;
    if (msg.pn !== undefined) peer.pn = pn;
  }

  function applySeats(seats) {
    const owned = new Map();
    for (const [seatId, owner] of Object.entries(seats || {})) if (owner) owned.set(owner, seatId);
    for (const peer of peers.values()) peer.seatId = owned.get(peer.peerId) || null;
  }

  function showChat(peerId, text) {
    const peer = peers.get(peerId);
    if (!peer) return;
    peer.chat = cleanText(text, 140);
    peer.chatUntil = now() + CHAT_MS;
  }

  function showEmote(peerId, icon) {
    const peer = peers.get(peerId);
    if (!peer) return;
    peer.emote = cleanText(icon, 8);
    peer.emoteUntil = now() + EMOTE_MS;
  }

  // Voice / screen-share state from houseRtc: halo while talking, small badge on the name.
  function setPeerRtc(peerId, state) {
    const peer = peers.get(peerId);
    if (!peer || !state) return;
    peer.mic = !!state.mic;
    peer.speaking = !!state.speaking;
    peer.sharing = !!state.sharing;
    if (state.radio !== undefined) peer.radio = !!state.radio;
    if (state.boombox !== undefined) peer.boombox = state.boombox === true;
  }

  const peerRoom = peerId => (peers.get(peerId) || {}).room || '';
  const peerShirt = peerId => (peers.get(peerId) || {}).shirt || '';

  function seatOf(peer) {
    // A friend playing at the study's game table (study-chess.js).
    const chess = typeof houseChess !== 'undefined' && peer.room === '日记室' ? houseChess.seatCoords?.(peer.peerId) : null;
    if (chess) return chess;
    if (!peer.seatId) return null;
    const cinema = typeof houseCinema !== 'undefined' ? houseCinema : root.houseCinema;
    const seat = cinema && cinema.seatCoords ? cinema.seatCoords(peer.seatId) : null;
    return seat && Number.isFinite(seat.x) && Number.isFinite(seat.y) && Number.isFinite(seat.z) ? seat : null;
  }

  // A jumping friend's contact shadow: two crossed flat squares that darken the floor under them.
  function drawShadow(x, ground, z, height) {
    if (typeof gl === 'undefined' || !gl?.blendFuncSeparate) return;
    const size = 0.56 * (1 - Math.min(0.4, height * 0.22)), shade = 1 - 0.22 * (1 - Math.min(0.6, height * 0.3));
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.ZERO, gl.ONE);
    try {
      for (const turn of [0, Math.PI / 4]) {
        draw(CUBE, chain(translate(x, ground + 0.012, z), rotY(turn), scale(size, 0.004, size)), [shade, shade, shade], null, 1);
      }
    } finally {
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ZERO);
    }
  }

  // 手持低音炮: a charcoal box by the right hand, a handle on top, two brass cones facing out. `y`: its middle.
  function drawBoombox(base, y) {
    const box = (px, py, pz, w, h, d, c, turn = 0) =>
      draw(CUBE, chain(base, translate(px, py, pz), rotX(turn), scale(w, h, d)), rgb(c));
    box(0.64, y, 0.04, 0.2, 0.32, 0.62, '#2b2d31');
    for (const pz of [-0.14, 0.22]) box(0.64, y + 0.19, pz, 0.05, 0.08, 0.05, '#8a8d93');
    box(0.64, y + 0.24, 0.04, 0.06, 0.04, 0.42, '#8a8d93');
    for (const pz of [-0.12, 0.2]) {
      for (const turn of [0, Math.PI / 4]) box(0.75, y - 0.02, pz, 0.03, 0.19, 0.19, '#c9983f', turn);
      box(0.76, y - 0.02, pz, 0.05, 0.08, 0.08, '#16121c');
    }
  }

  // Same proportions as drawKid() in room.js. `off` moves a peer in another visible room into place.
  function drawAvatar(peer, at, seat, off = HERE) {
    const px = seat ? seat.x : at.x;
    const pz = seat ? seat.z : at.z;
    const x = px + off.x, z = pz + off.z;
    const face = seat ? num(seat.face, at.yaw) : at.yaw;
    const air = !seat && at.y > AIR;
    const walking = !seat && !air && peer.moving;
    // Cinema seats carry their own height; everyone else stands on the hall floor / stairs / ramp.
    const ground = (seat ? 0 : groundY(peer, px, pz)) + off.y;
    const yOff = seat ? seat.y - 0.56 + off.y : ground + at.y + (walking ? Math.abs(Math.sin(peer.walk)) * 0.06 : 0);
    if (air) drawShadow(x, ground, z, at.y);
    // Crouching, crawling or punching friends use the same rig as this player (room.js).
    if ((peer.blend > 0 || peer.punch > 0) && typeof drawKidRig === 'function') {
      drawKidRig({ x, y: yOff, z, face, shirt: peer.shirt, blend: seat ? 0 : peer.blend, punch: peer.punch,
        walk: peer.walk, moving: walking, air, seated: !!seat, hat: peer.hat });
      // Set down beside a friend who crouches or crawls.
      if (peer.boombox) drawBoombox(chain(translate(x, yOff, z), rotY(face)), peer.blend > 0.5 && !seat ? 0.17 : 0.46);
      return;
    }
    const base = chain(translate(x, yOff, z), rotY(face));
    if (peer.boombox) drawBoombox(base, 0.46);
    const part = (px, py, pz, w, h, d, c) =>
      draw(CUBE, chain(base, translate(px, py, pz), scale(w, h, d)), rgb(c));
    const limb = (px, py, len, angle, c, end) => {
      // The cloth ends where the hand (or shoe, 0.16 tall, centred at `len`) begins: they never share a surface.
      const joint = chain(base, translate(px, py, 0), rotX(angle)), cloth = len - 0.08;
      draw(CUBE, chain(joint, translate(0, -cloth / 2, 0), scale(0.2, cloth, 0.22)), rgb(c));
      draw(CUBE, chain(joint, translate(0, -len, 0.04), scale(0.22, 0.16, 0.3)), rgb(end));
    };
    const swing = walking ? Math.sin(peer.walk) * 0.7 : 0;
    const legL = air ? -0.5 : swing, legR = air ? -0.3 : -swing;
    const armL = seat ? -0.32 : air ? -1.1 : -swing, armR = seat ? -0.32 : air ? -1.1 : swing;
    // The holiday clothes on the same joints (holiday-christmas.js); they stand in for the plain body.
    const dressed = () => {
      const X = peer.hat > 0 ? root.houseChristmas : null;
      if (!X?.drawSuit) return false;
      const joint = (jx, jy, angle) => chain(base, translate(jx, jy, 0), rotX(angle));
      const thighs = seat ? [-0.15, 0.15].map(sx => joint(sx, 0.56, -Math.PI / 2)) : [joint(-0.15, 0.62, legL), joint(0.15, 0.62, legR)];
      // Seated: the shin hangs from the end of the thigh, long enough for the shoe to keep its place.
      const shins = seat ? [-0.15, 0.15].map(sx => chain(base, translate(sx, 0.5, 0.42), scale(1, 1.36, 1))) : thighs.map(m => chain(m, translate(0, -0.28, 0)));
      return X.drawSuit(peer.hat, { torso: base, arms: [joint(-0.39, 1.18, armL), joint(0.39, 1.18, armR)], thighs, shins, folded: !!seat }, false) > 0;
    };
    if (!dressed()) {
      if (seat) {
        // Bent seated legs: forward thigh + downward shin + shoe
        for (const sx of [-0.15, 0.15]) {
          part(sx, 0.56, 0.22, 0.2, 0.2, 0.44, PANTS);
          part(sx, 0.34, 0.42, 0.2, 0.36, 0.2, PANTS);
          part(sx, 0.12, 0.48, 0.22, 0.14, 0.3, SHOE);
        }
      } else {
        // In the air: legs tucked forward, arms up (the same pose as the local kid's jump).
        limb(-0.15, 0.62, 0.55, legL, PANTS, SHOE);
        limb(0.15, 0.62, 0.55, legR, PANTS, SHOE);
      }
      part(0, 0.92, 0, 0.58, 0.62, 0.34, peer.shirt);
      limb(-0.39, 1.18, 0.48, armL, peer.shirt, SKIN);
      limb(0.39, 1.18, 0.48, armR, peer.shirt, SKIN);
    }
    part(0, 1.5, 0, 0.56, 0.52, 0.5, SKIN);
    part(-0.12, 1.54, 0.26, 0.07, 0.1, 0.02, '#16121c');
    part(0.12, 1.54, 0.26, 0.07, 0.1, 0.02, '#16121c');
    part(0, 1.39, 0.26, 0.16, 0.04, 0.02, '#b0402a');
    part(0, 1.72, -0.04, 0.62, 0.2, 0.56, SHOE);
    part(0, 1.84, 0, 0.6, 0.14, 0.54, HAIR);
    part(0, 1.8, 0.34, 0.4, 0.05, 0.22, HAIR);
    if (peer.hat > 0) root.houseChristmas?.drawOutfit?.(peer.hat, base, false);
  }

  function canRender() {
    return typeof draw === 'function' && typeof CUBE !== 'undefined' && typeof chain === 'function'
      && typeof rgb === 'function' && typeof translate === 'function' && typeof rotY === 'function'
      && typeof rotX === 'function' && typeof scale === 'function';
  }

  // Named drawPeers so it does not shadow the renderer's global draw().
  function drawPeers(dt, currentRoomName, currentSub = -1) {
    if (!canRender()) return;
    const t = now();
    const sub = cleanSub(currentSub);
    const see = viewFrom(currentRoomName, sub);
    // One call per frame: every animation advances exactly once, seen or not.
    for (const peer of peers.values()) {
      if (peer.moving) peer.walk += num(dt, 0) * 10;
      peer.punch = Math.max(0, peer.punch - num(dt, 0));
      peer.blend += (peer.ps - peer.blend) * (1 - Math.exp(-num(dt, 0) / 0.09));
      if (Math.abs(peer.ps - peer.blend) < 0.005) peer.blend = peer.ps;
      const off = see(peer);
      if (off) drawAvatar(peer, pose(peer, t), seatOf(peer), off);
    }
  }

  function overlayRoot() {
    if (typeof document === 'undefined' || !document.body) return null;
    let overlay = document.getElementById('mpOverlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'mpOverlay';
      document.body.appendChild(overlay);
    }
    return overlay;
  }

  function createTag(overlay) {
    const make = className => {
      const el = document.createElement('div');
      el.className = className;
      return el;
    };
    const tag = { box: make('mp-tag'), emote: make('mp-emote'), bubble: make('mp-bubble'), name: make('mp-name') };
    tag.box.append(tag.emote, tag.bubble, tag.name);
    overlay.appendChild(tag.box);
    return tag;
  }

  const setText = (el, text) => {
    if (el.textContent !== text) el.textContent = text;
    el.hidden = !text;
  };

  function syncOverlay(vp, vw, vh, currentRoomName, currentSub = -1) {
    const overlay = overlayRoot();
    if (!overlay) return;
    const t = now();
    const sub = cleanSub(currentSub);
    const view = typeof canvas !== 'undefined' && canvas && canvas.getBoundingClientRect
      ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
    const see = viewFrom(currentRoomName, sub);
    for (const peer of peers.values()) {
      let screen = null;
      const off = see(peer);
      if (vp && vp.length === 16 && vw > 0 && vh > 0 && off) {
        const seat = seatOf(peer);
        const at = seat || pose(peer, t);
        const x = at.x + off.x, z = at.z + off.z;
        const y = off.y + (seat ? seat.y + 1.48 : groundY(peer, at.x, at.z) + at.y + 1.95 - [0, 0.45, 1.1][peer.ps]);
        const w = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
        if (w > 0.01) {
          const nx = (vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / w;
          const ny = (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / w;
          if (Math.abs(nx) <= 1.1 && Math.abs(ny) <= 1.1) {
            screen = { left: view.left + (nx + 1) / 2 * vw, top: view.top + (1 - ny) / 2 * vh };
          }
        }
      }
      if (!screen) {
        if (peer.el) peer.el.box.hidden = true;
        continue;
      }
      if (!peer.el) peer.el = createTag(overlay);
      const badge = (peer.sharing ? ' 📡' : '') + (peer.mic ? (peer.speaking ? ' 🔊' : ' 🎙️') : '') + (peer.radio ? ' 📻' : '');
      setText(peer.el.name, (peer.role === 'host' ? '🏠 ' : '') + (peer.name || '朋友') + badge);
      if (peer.el.name.classList.contains('mp-speaking') !== peer.speaking) {
        peer.el.name.classList.toggle('mp-speaking', peer.speaking);
      }
      setText(peer.el.bubble, t < peer.chatUntil ? peer.chat : '');
      setText(peer.el.emote, t < peer.emoteUntil ? peer.emote : '');
      peer.el.box.hidden = false;
      peer.el.box.style.transform =
        `translate(${screen.left.toFixed(1)}px, ${screen.top.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }

  // Current (interpolated) local positions of peers in one room, for doors and the entry sensor.
  function peersIn(roomName) {
    const t = now(), out = [];
    for (const peer of peers.values()) {
      if (!roomName || peer.room !== roomName) continue;
      const at = pose(peer, t);
      out.push({ peerId: peer.peerId, x: at.x, z: at.z, lv: peer.lv === 1 ? 1 : 0 });
    }
    return out;
  }
  const hallPeers = () => peersIn('大厅');
  // Where a friend's voice comes from, in their own room's coordinates (y: feet).
  function voicePose(peerId) {
    const peer = peers.get(peerId);
    if (!peer) return null;
    const seat = seatOf(peer), at = seat || pose(peer, now());
    const y = seat ? seat.y - 0.56 : groundY(peer, at.x, at.z) + at.y;
    return { room: peer.room, sub: peer.sub ?? -1, x: at.x, y, z: at.z };
  }

  root.houseAvatars = Object.freeze({
    syncPeers, upsertPeer, removePeer, applyPresence, applySeats,
    showChat, showEmote, clear, draw: drawPeers, syncOverlay, setPeerRtc, peerRoom, peerShirt,
    peersIn, hallPeers, voicePose,
  });
})();
