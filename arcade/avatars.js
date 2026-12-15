/* Remote players: 3D avatars plus screen-space name / chat / emote bubbles.
   Classic script, bare-VM safe. All remote strings go through textContent. */
(() => {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;

  const LERP_MS = 140, CHAT_MS = 5000, EMOTE_MS = 3200;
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
        x: 0, z: 0, lv: 0, yaw: 0, moving: false, seatId: null, walk: 0,
        from: { x: 0, z: 0, yaw: 0 }, receivedAt: 0,
        chat: '', chatUntil: 0, emote: '', emoteUntil: 0, el: null,
        mic: false, speaking: false, sharing: false };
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
      peer.lv = cleanLv(data.lv);
      peer.moving = !!data.moving;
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
    return {
      x: peer.from.x + (peer.x - peer.from.x) * k,
      z: peer.from.z + (peer.z - peer.from.z) * k,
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
    peer.from = snap ? { x, z, yaw } : current;
    Object.assign(peer, { room, sub, lv, x, z, yaw, receivedAt: t });
    if (msg.moving !== undefined) peer.moving = !!msg.moving;
    if (msg.seatId !== undefined) peer.seatId = msg.seatId || null;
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
  }

  const peerRoom = peerId => (peers.get(peerId) || {}).room || '';
  const peerShirt = peerId => (peers.get(peerId) || {}).shirt || '';

  function seatOf(peer) {
    if (!peer.seatId) return null;
    const cinema = typeof houseCinema !== 'undefined' ? houseCinema : root.houseCinema;
    const seat = cinema && cinema.seatCoords ? cinema.seatCoords(peer.seatId) : null;
    return seat && Number.isFinite(seat.x) && Number.isFinite(seat.y) && Number.isFinite(seat.z) ? seat : null;
  }

  // Same proportions as drawKid() in room.js.
  function drawAvatar(peer, at, seat) {
    const x = seat ? seat.x : at.x;
    const z = seat ? seat.z : at.z;
    const face = seat ? num(seat.face, at.yaw) : at.yaw;
    const walking = !seat && peer.moving;
    // Cinema seats carry their own height; everyone else stands on the hall floor / stairs / ramp.
    const ground = seat ? 0 : groundY(peer, x, z);
    const yOff = seat ? seat.y - 0.56 : ground + (walking ? Math.abs(Math.sin(peer.walk)) * 0.06 : 0);
    const base = chain(translate(x, yOff, z), rotY(face));
    const part = (px, py, pz, w, h, d, c) =>
      draw(CUBE, chain(base, translate(px, py, pz), scale(w, h, d)), rgb(c));
    const limb = (px, py, len, angle, c, end) => {
      const joint = chain(base, translate(px, py, 0), rotX(angle));
      draw(CUBE, chain(joint, translate(0, -len / 2, 0), scale(0.2, len, 0.22)), rgb(c));
      draw(CUBE, chain(joint, translate(0, -len, 0.04), scale(0.22, 0.16, 0.3)), rgb(end));
    };
    const swing = walking ? Math.sin(peer.walk) * 0.7 : 0;
    if (seat) {
      // Bent seated legs: forward thigh + downward shin + shoe
      for (const sx of [-0.15, 0.15]) {
        part(sx, 0.56, 0.22, 0.2, 0.2, 0.44, PANTS);
        part(sx, 0.34, 0.42, 0.2, 0.36, 0.2, PANTS);
        part(sx, 0.12, 0.48, 0.22, 0.14, 0.3, SHOE);
      }
    } else {
      limb(-0.15, 0.62, 0.55, swing, PANTS, SHOE);
      limb(0.15, 0.62, 0.55, -swing, PANTS, SHOE);
    }
    part(0, 0.92, 0, 0.58, 0.62, 0.34, peer.shirt);
    limb(-0.39, 1.18, 0.48, seat ? -0.32 : -swing, peer.shirt, SKIN);
    limb(0.39, 1.18, 0.48, seat ? -0.32 : swing, peer.shirt, SKIN);
    part(0, 1.5, 0, 0.56, 0.52, 0.5, SKIN);
    part(-0.12, 1.54, 0.26, 0.07, 0.1, 0.02, '#16121c');
    part(0.12, 1.54, 0.26, 0.07, 0.1, 0.02, '#16121c');
    part(0, 1.39, 0.26, 0.16, 0.04, 0.02, '#b0402a');
    part(0, 1.72, -0.04, 0.62, 0.2, 0.56, SHOE);
    part(0, 1.84, 0, 0.6, 0.14, 0.54, HAIR);
    part(0, 1.8, 0.34, 0.4, 0.05, 0.22, HAIR);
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
    for (const peer of peers.values()) {
      if (!sameSpace(peer, currentRoomName, sub)) continue;
      if (peer.moving) peer.walk += num(dt, 0) * 10;
      drawAvatar(peer, pose(peer, t), seatOf(peer));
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
    for (const peer of peers.values()) {
      let screen = null;
      if (vp && vp.length === 16 && vw > 0 && vh > 0 && sameSpace(peer, currentRoomName, sub)) {
        const seat = seatOf(peer);
        const at = seat || pose(peer, t);
        const x = at.x, y = seat ? seat.y + 1.48 : groundY(peer, at.x, at.z) + 1.95, z = at.z;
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
      const badge = (peer.sharing ? ' 📡' : '') + (peer.mic ? (peer.speaking ? ' 🔊' : ' 🎙️') : '');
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

  root.houseAvatars = Object.freeze({
    syncPeers, upsertPeer, removePeer, applyPresence, applySeats,
    showChat, showEmote, clear, draw: drawPeers, syncOverlay, setPeerRtc, peerRoom, peerShirt,
    peersIn, hallPeers,
  });
})();
