(function () {
  'use strict';

  const VERSION = 1;
  const PUBLIC_ROOMS = Object.freeze(['大厅', '影院']);
  const OPTIONAL_ROOMS = Object.freeze([...PUBLIC_ROOMS, '花园', '网络房', '音乐室', '游戏室', '照片厅', '回忆馆', '日记室', '编程室']);
  // All optional rooms (including 日记室 / 编程室) default to closed and can be toggled by the host at any time.
  const NEVER_SHARED = Object.freeze([]);
  const Z_MIN = -60, Z_MAX = 80;   // presence z: garden (north) .. storybook town (south)
  const MAX_SUB = 19;   // gallery album index (20 albums): presence 'sub' inside 照片厅
  const RTC_LIMITS = Object.freeze({
    maxSdpBytes: 16384, maxIceBatch: 8, maxCandidateBytes: 1024, maxVoicePeers: 6,
  });
  const CINEMA_SEATS = Object.freeze(Array.from({ length: 6 }, (_, index) => 'seat-' + index));
  const EMOTES = Object.freeze({ wave: '👋', clap: '👏', heart: '❤️', popcorn: '🍿', laugh: '😄', tvlive: '📡', tvdirect: '✨',
    santa: '🎅', gift: '🎁', snow: '❄️' });
  const LIMITS = Object.freeze({
    maxName: 24, maxChat: 140, maxTitle: 120, maxUrl: 512, maxRoomGuests: 6, presenceHz: 20,
  });

  function containsLocalReference(value) {
    return /\b(?:blob|file):|(?:^|\s)(?:[a-z]:[\\/]|\\\\|\/(?:Users|home|private|tmp|var|Volumes|storage)\/)/i.test(value);
  }

  // TextEncoder is unavailable in a bare VM. Count UTF-8 bytes by code point.
  function fitsSignal(value, limit) {
    return typeof value === 'string' && !containsLocalReference(value) && fitsBytes(value, limit);
  }

  function fitsBytes(value, limit) {
    if (value.length > limit) return false;
    for (const char of value) {
      const code = char.codePointAt(0);
      limit -= code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
      if (limit < 0) return false;
    }
    return true;
  }

  const TABLE_GAMES = Object.freeze(['liars-tavern', 'splash-dash', 'fire-ice', 'starlight-arena', 'sunset-circuit']);
  // The study's game table (study-chess.js): red / black stones, black / white stones.
  const CHESS_SEATS = Object.freeze(['chess-a', 'chess-b']);
  const TABLE_LIMITS =Object.freeze({ maxBytes: 2048, maxDepth: 5, maxTo: 64 });
  const XMAS_GIFTS = 12;                 // holiday-christmas.js GIFT_SPOTS
  function xmasGifts(list) {
    if (!Array.isArray(list) || list.length > XMAS_GIFTS) return null;
    const out = [], ids = new Set();
    for (const g of list) {
      if (!g || !Number.isInteger(g.id) || g.id < 1 || g.id > 64 || ids.has(g.id) || !Number.isInteger(g.hatId) || g.hatId < 1 || g.hatId > 4
        || !Number.isInteger(g.spot) || g.spot < 0 || g.spot >= XMAS_GIFTS) return null;
      ids.add(g.id);
      out.push({ id: g.id, hatId: g.hatId, spot: g.spot });
    }
    return out;
  }

  // A plain JSON tree from any realm: bounded depth, finite numbers, no prototype keys or local paths.
  function safeTree(value, depth) {
    if (value === null || typeof value === 'boolean') return true;
    if (typeof value === 'number') return Number.isFinite(value);
    if (typeof value === 'string') return !containsLocalReference(value);
    if (typeof value !== 'object' || depth > TABLE_LIMITS.maxDepth) return false;
    if (!Array.isArray(value)) {
      const proto = Object.getPrototypeOf(value);
      if (proto !== null && Object.getPrototypeOf(proto) !== null) return false;
    }
    return Object.keys(value).every(key => !['__proto__', 'constructor', 'prototype'].includes(key)
      && !containsLocalReference(key) && safeTree(value[key], depth + 1));
  }

  function sanitizeText(value, maxLen) {
    if (typeof value !== 'string') return '';
    const cleaned = value.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
    if (containsLocalReference(cleaned)) return '';
    return Array.from(cleaned).slice(0, maxLen).join('');
  }

  function sanitizeShirt(hex) {
    return typeof hex === 'string' && hex.length === 7 && /^#[a-f\d]{6}$/i.test(hex)
      ? hex.toLowerCase() : '#e52521';
  }

  function sanitizeMediaUrl(value) {
    if (typeof value !== 'string' || /[\x00-\x1f\x7f-\x9f]/.test(value)) return '';
    const url = value.trim();
    if (containsLocalReference(url) || url.length > LIMITS.maxUrl || url.includes('\\')) return '';
    const authority = /^https?:\/\/([^/?#]+)/i.exec(url)?.[1];
    if (!authority || authority.includes('@')) return '';

    // Browser and Node expose URL, while a fresh VM can run the classic script alone.
    if (typeof URL === 'function') {
      try {
        const parsed = new URL(url);
        return parsed.hostname && !parsed.username && !parsed.password ? url : '';
      } catch {
        return '';
      }
    }

    const host = /^(\[[a-f\d:.]+\]|[^\s:%[\]]+)(?::(\d*))?$/i.exec(authority);
    if (!host || Number(host[2] || 0) > 65535) return '';
    const name = host[1];
    if (name.startsWith('[')) {
      const blocks = name.slice(1, -1).split('::');
      if (blocks.length > 2) return '';
      const groups = blocks.flatMap(block => block ? block.split(':') : []);
      let size = groups.length;
      for (let index = 0; index < groups.length; index++) {
        const group = groups[index];
        if (/^[a-f\d]{1,4}$/i.test(group)) continue;
        const octets = group.split('.');
        if (index !== groups.length - 1 || octets.length !== 4
          || !octets.every(octet => /^(?:0|[1-9]\d{0,2})$/.test(octet) && +octet <= 255)
          || !name.endsWith(group + ']')) return '';
        size++;
      }
      if (blocks.length === 2 ? size >= 8 : size !== 8) return '';
    } else {
      if (/[<>^|]/.test(name)) return '';
      const labels = name.replace(/\.$/, '').split('.');
      const isIpv4Number = label => /^(?:\d+|0x[a-f\d]*)$/i.test(label);
      if (isIpv4Number(labels[labels.length - 1])) {
        if (labels.length > 4 || !labels.every(isIpv4Number)) return '';
        const numbers = labels.map(label => {
          if (/^0x/i.test(label)) return Number('0x' + (label.slice(2) || '0'));
          if (/^0\d/.test(label)) return /^[0-7]+$/.test(label) ? parseInt(label, 8) : NaN;
          return Number(label);
        });
        if (!numbers.every((number, index) => number < (index === numbers.length - 1
          ? 256 ** (5 - numbers.length) : 256))) return '';
      }
    }
    return url;
  }

  function allowedRooms(value) {
    return OPTIONAL_ROOMS.filter(room => !NEVER_SHARED.includes(room) && (PUBLIC_ROOMS.includes(room)
      || (Array.isArray(value) && value.includes(room))));
  }

  function validateClientMessage(raw) {
    const invalid = { ok: false, error: 'invalid_message' };
    if (!raw || typeof raw !== 'object' || raw.v !== VERSION || typeof raw.type !== 'string') {
      return invalid;
    }

    const msg = { v: VERSION, type: raw.type };
    const finite = Number.isFinite;
    const validId = id => typeof id === 'string' && id.length >= 8 && id.length <= 64
      && /^[a-f\d]+$/i.test(id);
    const identifier = id => typeof id === 'string' && id.length > 0;
    const identity = () => ({
      name: sanitizeText(raw.name, LIMITS.maxName) || '朋友',
      shirt: sanitizeShirt(raw.shirt),
    });

    switch (raw.type) {
      case 'create_room': {
        const passcode = typeof raw.passcode === 'string'
          ? raw.passcode.replace(/[\x00-\x1f\x7f-\x9f]/g, '').trim().slice(0, 128)
          : '';
        Object.assign(msg, identity(), { allowedRooms: allowedRooms(raw.allowedRooms), passcode });
        break;
      }
      case 'knock':
        if (!validId(raw.roomId) || !validId(raw.inviteCode)) return invalid;
        Object.assign(msg, identity(), {
          roomId: raw.roomId.toLowerCase(), inviteCode: raw.inviteCode.toLowerCase(),
        });
        break;
      // Back into a slot the relay is still holding. The token is the only proof of identity.
      case 'reconnect':
        if (!validId(raw.roomId) || typeof raw.peerId !== 'string' || !/^(?:host|guest)-[a-f\d]{8}$/.test(raw.peerId)
          || typeof raw.reconnectToken !== 'string' || !/^[a-f\d]{32,128}$/i.test(raw.reconnectToken)
          || raw.reconnectToken.length % 2) return invalid;
        Object.assign(msg, { roomId: raw.roomId.toLowerCase(), peerId: raw.peerId, reconnectToken: raw.reconnectToken.toLowerCase() });
        break;
      case 'leave':
        break;
      case 'admit':
        if (!identifier(raw.knockId)) return invalid;
        msg.knockId = raw.knockId;
        if (raw.allowedRooms !== undefined) msg.allowedRooms = allowedRooms(raw.allowedRooms);
        break;
      case 'deny':
        if (!identifier(raw.knockId)) return invalid;
        msg.knockId = raw.knockId;
        break;
      case 'kick':
        if (!identifier(raw.peerId)) return invalid;
        msg.peerId = raw.peerId;
        break;
      case 'lock_room':
        if (typeof raw.locked !== 'boolean') return invalid;
        msg.locked = raw.locked;
        break;
      case 'update_rooms':
        msg.allowedRooms = allowedRooms(raw.allowedRooms);
        break;
      case 'presence':
        if (!Number.isInteger(raw.seq) || raw.seq < 0 || typeof raw.room !== 'string'
          || !finite(raw.x) || !finite(raw.z) || !finite(raw.yaw) || typeof raw.moving !== 'boolean'
          || (raw.seatId !== null && !CINEMA_SEATS.includes(raw.seatId))
          || (raw.sub !== undefined && !Number.isInteger(raw.sub))
          || (raw.lv !== undefined && raw.lv !== 0 && raw.lv !== 1)
          || (raw.ps !== undefined && raw.ps !== 0 && raw.ps !== 1 && raw.ps !== 2)
          || (raw.pn !== undefined && raw.pn !== 0 && raw.pn !== 1)
          || (raw.y !== undefined && !finite(raw.y))
          || (raw.hat !== undefined && !Number.isInteger(raw.hat))) return invalid;
        Object.assign(msg, {
          seq: raw.seq, room: sanitizeText(raw.room, 24),
          // x is wide enough for a 20-door photo gallery hallway; z reaches from the
          // garden (-29) to the far end of the walkable storybook town (z 50+).
          x: Math.max(-160, Math.min(160, raw.x)), z: Math.max(Z_MIN, Math.min(Z_MAX, raw.z)),
          yaw: raw.yaw, moving: raw.moving, seatId: raw.seatId,
          sub: raw.sub === undefined ? -1 : Math.max(-1, Math.min(MAX_SUB, raw.sub)),
          // 小屋 2.0: the hall floor a peer stands on (0 = 1F / stairs / town, 1 = 2F).
          lv: raw.lv === 1 ? 1 : 0,
          // Posture (0 standing, 1 crouched, 2 prone) and whether an arm is punching right now.
          ps: raw.ps === 1 || raw.ps === 2 ? raw.ps : 0, pn: raw.pn === 1 ? 1 : 0,
          // Jump height above the floor under the player.
          y: raw.y === undefined ? 0 : Math.max(0, Math.min(8, raw.y)),
        });
        // Gifted outfit (1..4); absent means none.
        if (raw.hat > 0) msg.hat = Math.min(4, raw.hat);
        break;
      case 'claim_seat':
        if (!CINEMA_SEATS.includes(raw.seatId)) return invalid;
        msg.seatId = raw.seatId;
        break;
      case 'release_seat':
        break;
      case 'chat':
        msg.text = sanitizeText(raw.text, LIMITS.maxChat);
        if (!msg.text) return invalid;
        break;
      case 'emote':
        if (typeof raw.kind !== 'string' || !Object.hasOwn(EMOTES, raw.kind)) return invalid;
        msg.kind = raw.kind;
        break;
      case 'rtc_offer':
      case 'rtc_answer':
        if (!identifier(raw.to) || !raw.sdp || !fitsSignal(raw.sdp, RTC_LIMITS.maxSdpBytes)) return invalid;
        Object.assign(msg, { to: raw.to, sdp: raw.sdp });
        break;
      case 'rtc_ice':
        if (!identifier(raw.to) || !Array.isArray(raw.cands)
          || !raw.cands.length || raw.cands.length > RTC_LIMITS.maxIceBatch) return invalid;
        msg.to = raw.to;
        msg.cands = [];
        for (const item of raw.cands) {
          if (!item || !fitsSignal(item.candidate, RTC_LIMITS.maxCandidateBytes)) return invalid;
          const { candidate, sdpMid, sdpMLineIndex } = item;
          if (sdpMid != null && (typeof sdpMid !== 'string' || sdpMid.length > 64
            || containsLocalReference(sdpMid))) return invalid;
          if (sdpMLineIndex != null && (!Number.isInteger(sdpMLineIndex)
            || sdpMLineIndex < 0 || sdpMLineIndex > 64)) return invalid;
          const cand = { candidate };
          if (sdpMid !== undefined) cand.sdpMid = sdpMid;
          if (sdpMLineIndex !== undefined) cand.sdpMLineIndex = sdpMLineIndex;
          msg.cands.push(cand);
        }
        break;
      case 'rtc_state':
        if (typeof raw.mic !== 'boolean' || typeof raw.speaking !== 'boolean'
          || typeof raw.sharing !== 'boolean'
          || (raw.radio !== undefined && typeof raw.radio !== 'boolean')) return invalid;
        Object.assign(msg, { mic: raw.mic, speaking: raw.speaking, sharing: raw.sharing, radio: raw.radio === true });
        // Hall music broadcast (optional): the flag, the MediaStream and track ids the music arrives under, and
        // whether the host carries it around (手持低音炮) instead of leaving it to the hall's stage.
        msg.musicSharing = Boolean(raw.musicSharing);
        for (const field of ['musicStreamId', 'musicTrackId']) {
          const id = sanitizeText(raw[field], 80);
          msg[field] = /^[a-zA-Z0-9_-]{1,80}$/.test(id) ? id : '';
        }
        msg.boombox = msg.musicSharing && raw.boombox === true;
        break;
      case 'stereo_request': {
        const link = sanitizeMediaUrl(raw.url);
        const url = link.length <= 512 && /^https:\/\/(?:[a-z0-9-]+\.)*music\.163\.com(?:[/?#]|$)/i.test(link) ? link : '';
        const query = sanitizeText(raw.query, 120);
        if (!query && !url) return invalid;
        Object.assign(msg, { query, url });
        break;
      }
      case 'stereo_queue_op': {
        if (!['play', 'remove', 'clear'].includes(raw.op)) return invalid;
        const id = sanitizeText(raw.id, 40);
        if (raw.op !== 'clear' && !id) return invalid;
        Object.assign(msg, { op: raw.op, id });
        break;
      }
      case 'piano_note':
        if (!Number.isInteger(raw.key) || raw.key < -12 || raw.key > 24) return invalid;
        msg.key = raw.key;
        msg.vel = raw.vel === undefined ? 0.9 : raw.vel;
        if (!finite(msg.vel) || msg.vel < 0.1 || msg.vel > 1) return invalid;
        break;
      case 'chess_action': {
        // Shape only; whose turn it is and whether the move is legal is the relay's to say.
        const cell = (at, rows, cols) => at && typeof at === 'object' && Number.isInteger(at.r) && Number.isInteger(at.c)
          && at.r >= 0 && at.r < rows && at.c >= 0 && at.c < cols ? { r: at.r, c: at.c } : null;
        if (!['sit', 'stand', 'mode', 'move', 'undo', 'reset'].includes(raw.op)) return invalid;
        msg.op = raw.op;
        if (raw.op === 'sit') {
          if (!CHESS_SEATS.includes(raw.seat)) return invalid;
          msg.seat = raw.seat;
        }
        if (raw.op === 'undo') msg.n = raw.n === 2 ? 2 : 1;
        if (raw.op === 'mode' || raw.op === 'move') {
          if (raw.game !== 'xiangqi' && raw.game !== 'gomoku') return invalid;
          msg.game = raw.game;
        }
        if (raw.op === 'move' && raw.game === 'xiangqi') {
          const from = cell(raw.from, 10, 9), to = cell(raw.to, 10, 9);
          if (!from || !to) return invalid;
          Object.assign(msg, { from, to });
        } else if (raw.op === 'move') {
          const at = cell(raw, 15, 15);
          if (!at) return invalid;
          Object.assign(msg, at);
        }
        break;
      }
      case 'pet_cat':
        if (typeof raw.room !== 'string' || Array.from(raw.room).length > 24) return invalid;
        msg.room = sanitizeText(raw.room, 24);
        if (!msg.room) return invalid;
        break;
      case 'xmas_hat': {
        // holiday-christmas.js calls this field `type`; on the wire it is `kind`. Hats live in the hall only.
        // The host's Santa ceremony: the gift list, or clearing the plaza.
        if (raw.kind === 'reset') { msg.kind = 'reset'; break; }
        if (raw.kind === 'santa') {
          const gifts = xmasGifts(raw.gifts);
          if (!gifts) return invalid;
          Object.assign(msg, { kind: 'santa', gifts, count: gifts.length });
          break;
        }
        if (!['drop', 'take', 'unbox'].includes(raw.kind) || raw.room !== '大厅'
          || !Number.isInteger(raw.hatId) || raw.hatId < 1 || raw.hatId > 4) return invalid;
        Object.assign(msg, { kind: raw.kind, hatId: raw.hatId, room: raw.room });
        if (raw.kind === 'unbox') {
          if (!Number.isInteger(raw.boxId) || raw.boxId < 1 || raw.boxId > 64) return invalid;
          msg.boxId = raw.boxId;
          break;
        }
        if (typeof raw.dropId !== 'string' || !/^[\w-]{1,64}$/.test(raw.dropId)) return invalid;
        msg.dropId = raw.dropId;
        if (raw.kind === 'take') break;
        if (![raw.x, raw.y, raw.z, raw.vx, raw.vy, raw.vz].every(finite)) return invalid;
        const within = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
        Object.assign(msg, {
          x: within(raw.x, -160, 160), y: within(raw.y, -2, 14), z: within(raw.z, Z_MIN, 100),
          vx: within(raw.vx, -9, 9), vy: within(raw.vy, -9, 9), vz: within(raw.vz, -9, 9),
        });
        break;
      }
      case 'cat_state': {
        // The host's Tuanzi. An empty room releases guests back to their own.
        if (typeof raw.room !== 'string' || Array.from(raw.room).length > 24 || NEVER_SHARED.includes(raw.room)
          || !finite(raw.x) || !finite(raw.z) || !finite(raw.face) || typeof raw.petting !== 'boolean'
          || (raw.y !== undefined && !finite(raw.y))) return invalid;
        Object.assign(msg, {
          room: sanitizeText(raw.room, 24), x: Math.max(-60, Math.min(60, raw.x)), z: Math.max(Z_MIN, Math.min(Z_MAX, raw.z)),
          y: raw.y === undefined ? 0 : Math.max(0, Math.min(8, raw.y)), face: raw.face, petting: raw.petting,
        });
        break;
      }
      case 'table_enter':
      case 'table_leave':
        if (!TABLE_GAMES.includes(raw.game)) return invalid;
        msg.game = raw.game;
        break;
      case 'cinema_control_policy':
        if (typeof raw.allowGuests !== 'boolean') return invalid;
        msg.allowGuests = raw.allowGuests;
        break;
      case 'cinema_state':
        if (!['none', 'file', 'site', 'live'].includes(raw.mode) || typeof raw.playing !== 'boolean'
          || !finite(raw.pos) || raw.pos < 0 || !finite(raw.rate) || raw.rate < 0.5
          || raw.rate > 2) return invalid;
        Object.assign(msg, {
          mode: raw.mode, src: sanitizeMediaUrl(raw.src), title: sanitizeText(raw.title, LIMITS.maxTitle),
          playing: raw.playing, pos: raw.pos, rate: raw.rate,
        });
        if (raw.mode === 'live' && raw.forced === true) msg.forced = true;
        // The player just opened this film themselves: it may replace someone else's live picture.
        if (raw.mode === 'site' && raw.takeover === true) msg.takeover = true;
        break;
      case 'webroom_state':
        Object.assign(msg, {
          url: sanitizeMediaUrl(raw.url),
          title: sanitizeText(raw.title, LIMITS.maxTitle),
        });
        break;
      case 'stereo_state': {
        if (!['none', 'netease', 'music', 'local'].includes(raw.source)
          || typeof raw.playing !== 'boolean'
          || !finite(raw.pos) || raw.pos < 0
          || !finite(raw.dur) || raw.dur < 0) return invalid;
        const rate = raw.rate === undefined ? 1 : raw.rate;
        if (!finite(rate) || rate < 0.5 || rate > 2) return invalid;
        if (raw.lyricWindow !== undefined && (!Array.isArray(raw.lyricWindow) || raw.lyricWindow.length > 7)) {
          return invalid;
        }
        const lyricWindow = Array.isArray(raw.lyricWindow)
          ? raw.lyricWindow.slice(0, 7).map(line => sanitizeText(line, 120))
          : [];
        const lyricActive = raw.lyricActive === undefined ? -1 : raw.lyricActive;
        if (!Number.isInteger(lyricActive) || lyricActive < -1 || lyricActive > 6) return invalid;
        Object.assign(msg, {
          source: raw.source,
          url: raw.source === 'netease' ? sanitizeMediaUrl(raw.url) : '',
          title: sanitizeText(raw.title, LIMITS.maxTitle),
          artist: sanitizeText(raw.artist, LIMITS.maxTitle),
          playing: raw.playing,
          pos: raw.pos,
          dur: raw.dur,
          rate,
          lyricWindow,
          lyricActive: lyricActive < lyricWindow.length ? lyricActive : -1,
        });
        break;
      }
      case 'table_msg': {
        const { game, to, payload } = raw;
        if (!TABLE_GAMES.includes(game)) return invalid;
        if (to !== undefined && to !== null && (typeof to !== 'string' || !to.length
          || to.length > TABLE_LIMITS.maxTo || /[\x00-\x1f\x7f-\x9f]/.test(to))) return invalid;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !safeTree(payload, 1)) return invalid;
        const json = JSON.stringify(payload);
        if (!fitsBytes(json, TABLE_LIMITS.maxBytes)) return invalid;
        Object.assign(msg, { game, to: to ?? null, payload: JSON.parse(json) });
        break;
      }
      case 'ping':
        // `t0` samples the room clock; `ts` alone is the lighter round-trip probe.
        if (raw.ts !== undefined) {
          if (!finite(raw.ts)) return invalid;
          msg.ts = raw.ts;
          break;
        }
        if (!finite(raw.t0)) return invalid;
        msg.t0 = raw.t0;
        break;
      default:
        return invalid;
    }
    return { ok: true, msg };
  }

  function computeClockOffset(samples) {
    let lowestRtt = Infinity;
    let offset = 0;
    for (const { t0, t1, serverTime } of samples || []) {
      const rtt = t1 - t0;
      if (rtt >= 0 && rtt < lowestRtt && Number.isFinite(serverTime)) {
        lowestRtt = rtt;
        offset = serverTime - (t0 + t1) / 2;
      }
    }
    return offset;
  }

  function projectPlaybackPos(sync, nowServerMs) {
    if (!sync || sync.mode === 'none') return 0;
    if (!sync.playing) return Math.max(0, sync.pos);
    return Math.max(0, sync.pos + Math.max(0, (nowServerMs - sync.serverTime) / 1000) * (sync.rate || 1));
  }

  globalThis.houseNetProtocol = Object.freeze({
    VERSION, PUBLIC_ROOMS, OPTIONAL_ROOMS, NEVER_SHARED, MAX_SUB, CINEMA_SEATS, CHESS_SEATS, EMOTES, LIMITS, RTC_LIMITS,
    sanitizeText, sanitizeShirt, sanitizeMediaUrl, validateClientMessage,
    computeClockOffset, projectPlaybackPos,
  });
  if (typeof module !== 'undefined') module.exports = globalThis.houseNetProtocol;
})();
