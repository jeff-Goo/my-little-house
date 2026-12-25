/* Multiplayer client: WebSocket lifecycle, host/guest UI, presence, seats, chat.
   Classic script, bare-VM safe. Offline it does nothing but show one button.
   All dynamic text goes through textContent. */
(() => {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;

  const DEFAULT_SERVER = 'ws://127.0.0.1:8790/ws';
  const EMOTES = { wave: '👋', clap: '👏', heart: '❤️', popcorn: '🍿', laugh: '😄', santa: '🎅', gift: '🎁', snow: '❄️' };
  const PROBE_MS = 4000;
  const clockMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const SEATS = ['seat-0', 'seat-1', 'seat-2', 'seat-3', 'seat-4', 'seat-5'];
  const BASE_ROOMS = ['大厅', '影院'];
  const EXTRA_ROOMS = ['花园', '网络房', '音乐室', '游戏室', '照片厅', '回忆馆', '日记室', '编程室'];
  const PHOTO_ROOMS = ['照片厅', '回忆馆'];   // opt-in per room session, photos travel P2P only
  const GALLERY_ROOM = '照片厅';
  const MUSIC_ROOM = '音乐室', CINEMA_ROOM = '影院';
  const DENY_REASONS = {
    host_denied: '房主没有同意这次敲门', locked: '房间已上锁', room_locked: '房间已上锁',
    room_full: '房间人数已满', invalid_invite: '邀请链接无效', expired: '邀请链接已过期',
    invite_expired: '邀请链接已过期', no_room: '房间不存在', room_not_found: '房间不存在',
    room_unavailable: '房间不存在、已上锁或邀请已失效',
    invalid_passcode: '建房暗号不对或未填写，请向服主确认',
    room_limit: '房间数量已达上限或操作太频繁，请稍后再试',
  };

  let ws = null, status = 'offline';   // offline | connecting | knocking | online | reconnecting
  let role = null, peerId = null, roomId = '', inviteCode = '', expiresAt = 0;
  let allowedRooms = BASE_ROOMS.slice(), hostAllowed = BASE_ROOMS.slice();
  let seats = {}, mySeat = null, locked = false, serverUrl = '', hostName = '';
  const peers = new Map(), knocks = new Map();
  // Friends whose connection dropped: gone from the room, but the relay keeps their place for a while.
  const awayPeers = new Map();         // peerId -> { name, role }
  const tableListeners = new Set(), tableContextListeners = new Set(), noticeListeners = new Set();
  // What immersion.js turns into pills. While immersed the pill replaces the bottom toast.
  const immersed = () => !!root.houseImmersion?.immersed?.();
  const notify = notice => noticeListeners.forEach(fn => { try { fn(notice); } catch (error) { console.warn(error); } });
  const onNotice = fn => { noticeListeners.add(fn); return () => noticeListeners.delete(fn); };
  const pendingKnocks = () => (isHost() ? [...knocks].map(([id, knock]) => ({ id, name: knock.name })) : []);
  function answerKnock(id, type) {
    if (!isHost() || !knocks.has(id) || (type !== 'admit' && type !== 'deny')) return false;
    send(type === 'admit' ? { type, knockId: id, allowedRooms: hostAllowed } : { type, knockId: id });
    knocks.delete(id);
    render();
    return true;
  }
  let myShirt = '';
  let rtt = null;                      // smoothed round trip to the relay, ms
  const poseSeq = new Map();           // peerId -> newest position applied, by either path
  let lastRelayAt = 0;
  let seq = 0, lastPresence = null, lastSentAt = 0, lastCinemaTick = 0, lastState = null, lastStereoSig = '';
  let timers = [], warnedRoom = '', notice = '', lastLockToast = 0;
  let rates = { chat: [], emote: [], piano: [], pet: [], chess: [] };
  let ui = null, invite = null;
  // Voice / screen share / co-op
  let myName = '', rtcState = null, shareTitle = '', wasSharing = false;
  let liveRemote = null, liveDismissed = false, liveRoom = '', lastPetCheck = 0, wasPetting = false, pttKey = false;
  let sharedWebRoom = null; // cached latest host-shared Network Room page { url, title, revision }
  // Host local-film live stream (canvas/element capture of #cinemaVideo; never the desktop).
  let filmShare = null;          // { src } while the local film is being streamed
  let filmManualStopSrc = '';    // host pressed ⏹ on this film: no auto restart until a new film or a click
  let filmAutoFailSrc = '';      // auto start failed for this film: do not retry every tick
  let filmSharePending = false;
  let yieldGen = 0;              // someone else took the screen: a share still starting up must not go on air
  // Mac app Shared TV: the host's native wall screen (any web page) streamed live with its sound.
  let roomGen = 0;               // incremented on every teardown to invalidate pending async starts
  let tvShare = null;            // { title, handle } while the Shared TV is live
  let tvPending = false;
  let tvManualStop = false;      // host pressed stop on this open TV: no auto restart until it reopens
  let tvScreenOpen = false;      // last seen "a native TV page is open" (to reset tvManualStop)
  let tvFailAt = 0;              // last auto-start failure: retry gently, not every tick
  const TV_RETRY_MS = 5000;
  // Hybrid dual mode: 📺 满屏 + YouTube / Bilibili / Vimeo on the cinema wall hands the Shared TV live
  // stream off to direct full-quality site sync; anything else goes back to the live picture.
  let guestForcedLive = false;   // a guest pressed 📡 (or the host started the TV by hand): stay live
  let directReadySince = 0;      // first tick the screen became a direct candidate (0 = not a candidate)
  let directCandidateUrl = '';   // canonical URL for the current direct candidate stability window
  // Shared jukebox: the room's song requests, and the host's own live music broadcast.
  let jukeboxQueue = [];
  let musicShare = null;         // { kind: 'local' | 'tap' } while the host's hall music goes out
  let musicPending = false, musicGen = 0, songDraft = '';
  let tvStartGen = 0;            // invalidated on stop/handoff so stale async b.start() never fires
  let lastTvLiveReqAt = 0;       // host-side cooldown for guest 📡 requests
  const DIRECT_STABLE_MS = 1200; // rapid page transitions must not flap between LIVE and DIRECT
  const AUTO_SYNC_KINDS = ['youtube', 'bilibili', 'douyin', 'vimeo'];
  const SYNC_TIP = '✅ 影院里的 YouTube / B站 / 抖音 / Vimeo 会自动同步到朋友银幕，不需要投屏';
  const NATIVE_TAB_TIP = '在线网站（YouTube/B站/抖音）会自动同步；本地影片请先在影院打开文件再点直播；如需投其他网页标签页，请用 Chrome 打开小屋';
  const SHARE_LABELS = {
    stop: '⏹ 停止直播', film: '🎬 直播本片给朋友', synced: '✅ 影院已自动同步', tab: '🖥️ 投浏览器标签页',
    tvstop: '🔴 停止共享电视', tv: '📺 共享电视给朋友',
  };
  const SHARE_HINTS = {
    stop: '停止给朋友的直播',
    tvstop: '朋友正在实时看你的电视（挑片、B站/YouTube/抖音播放、弹幕和声音）。点此停止共享电视',
    tv: '把你电视上的实时画面和声音共享给朋友，一起挑片、一起看（只共享电视，不会投你的桌面）',
    film: '只把影院里这部本地影片的画面和声音直播给朋友（不会投你的桌面）',
    synced: '在线视频会自动同步给朋友，不需要投屏',
    tab: '投 Netflix / 爱奇艺等其他网页：在弹窗里只选那个标签页并勾选音频',
  };

  const protocol = () => root.houseNetProtocol;
  const avatars = () => root.houseAvatars;
  const sync = () => root.houseCinemaSync;
  const rtc = () => root.houseRtc;
  const tvBridge = () => root.houseTvBridge;
  const coop = () => root.houseCoop;
  const stereoApi = () => root.houseStereo;
  const chessApi = () => (typeof houseChess !== 'undefined' ? houseChess : root.houseChess);
  const CHESS_ROOM = '日记室';
  const photoSync = () => root.housePhotoSync;
  // Notify the P2P photo sync without letting its errors break the room.
  function photoCall(name, ...args) {
    const p = photoSync();
    if (!p || typeof p[name] !== 'function') return undefined;
    try { return p[name](...args); } catch { return undefined; }
  }
  const cinemaApi = () => (typeof houseCinema !== 'undefined' ? houseCinema : root.houseCinema);
  const webRoomApi = () => (typeof houseWebRoom !== 'undefined' ? houseWebRoom : root.houseWebRoom);
  const WEB_ROOM = '网络房';
  const clean = (v, max) => {
    const p = protocol();
    if (p && p.sanitizeText) return p.sanitizeText(v, max);
    return String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
  };

  const isOnline = () => status === 'online';
  const isHost = () => isOnline() && role === 'host';
  const isGuest = () => isOnline() && role === 'guest';
  const canEnterRoom = roomName => !isGuest() || allowedRooms.includes(roomName);
  // The open album inside 照片厅 (gallery.js 'place'), -1 everywhere else.
  function subFor(room) {
    const at = typeof place === 'number' ? place : -1;
    return room === GALLERY_ROOM && Number.isInteger(at) && at >= 0 && at <= 19 ? at : -1;
  }
  const currentSub = () => subFor(typeof currentRoomName === 'function' ? String(currentRoomName() ?? '')
    : (lastState ? String(lastState.room ?? '') : ''));
  const peerAllowedRooms = id => {
    const peer = peers.get(id);
    return peer && Array.isArray(peer.allowedRooms) ? peer.allowedRooms.slice() : [];
  };
  const allowedRoomList = () => allowedRooms.slice();
  const hostPeerId = () => {
    if (isHost()) return peerId;
    for (const [id, peer] of peers) if (peer.role === 'host') return id;
    return null;
  };
  const peerSummary = () => [...peers].map(([id, peer]) => ({
    peerId: id, role: peer.role, allowedRooms: (peer.allowedRooms || []).slice(),
  }));
  function notifyRoomLocked() {
    const t = Date.now();
    if (t - lastLockToast < 1500) return;
    lastLockToast = t;
    toast('房主暂未开放该房间');
  }

  function send(message) {
    if (!ws || ws.readyState !== 1) return false;
    ws.send(JSON.stringify({ v: 1, ...message }));
    return true;
  }

  // ------------------------------------------------------------ game table channel

  // Relay time minus this device's time, so a game can share the room's clock.
  const clockOffset = () => Math.round((sync()?.serverNow?.() ?? Date.now()) - Date.now());
  let tableOffset = 0;

  // Who runs each game's table: the first to sit down, as the relay says; the house host where nobody is.
  let tableHosts = {}, myGame = '', relayHasTables = false, cinemaShared = true;
  const tableHostOf = game => (game && tableHosts[game]) || hostPeerId();
  function enterTable(game) {
    myGame = String(game || '');
    if (!myGame || !isOnline() || !relayHasTables) return false;
    if (!tableHosts[myGame]) tableHosts[myGame] = peerId;          // empty table: ours, until the relay says otherwise
    return send({ type: 'table_enter', game: myGame });
  }
  function leaveTable(game) {
    if (myGame === game) myGame = '';
    if (!isOnline() || !relayHasTables) return false;
    return send({ type: 'table_leave', game });
  }

  function getTableContext(game = myGame) {
    const online = isOnline();
    const tableHost = online ? tableHostOf(game) : null;
    if (online) tableOffset = clockOffset();
    return {
      ...(online && { clockOffset: tableOffset }),
      online, isHost: online ? peerId === tableHost : isHost(), hostId: tableHost,
      self: { peerId: online ? peerId : null, name: myName, shirt: myShirt },
      peers: online ? [...peers].map(([id, p]) => ({ peerId: id, name: p.name, shirt: p.shirt, isHost: id === tableHost })) : [],
    };
  }

  const subscribe = (set, fn) => {
    if (typeof fn !== 'function') return () => {};
    set.add(fn);
    return () => { set.delete(fn); };
  };
  const onTableMsg = fn => subscribe(tableListeners, fn);
  const onTableContext = fn => subscribe(tableContextListeners, fn);
  // One failing listener must never break the room.
  const notifyTable = (set, value) => {
    for (const fn of [...set]) { try { fn(value); } catch { /* the game is not essential */ } }
  };
  const tableContextChanged = () => notifyTable(tableContextListeners, getTableContext());

  // "to" absent means everyone else at the table; a string means that one peer only.
  function sendTableMsg(game, payload, to) {
    if (!isOnline()) return false;
    const message = { type: 'table_msg', game, payload };
    if (to !== undefined && to !== null) message.to = to;
    const p = protocol();
    try {
      if (p && p.validateClientMessage && !p.validateClientMessage({ v: 1, ...message }).ok) return false;
      return send(message);
    } catch { return false; }
  }

  // ------------------------------------------------------------ seats

  function claimSeat(seatId) {
    if (!isOnline()) return true;
    if (!SEATS.includes(seatId)) return true;
    const owner = seats[seatId];
    if (owner && owner !== peerId) {
      toast(`该座位已被 ${nameOf(owner)} 占用`);
      return false;
    }
    mySeat = seatId;
    send({ type: 'claim_seat', seatId });
    return true;
  }

  function releaseSeat() {
    mySeat = null;
    if (isOnline()) send({ type: 'release_seat' });
  }

  function loseSeat(ownerName) {
    mySeat = null;
    toast(`该座位已被 ${ownerName} 占用`);
    const cinema = typeof houseCinema !== 'undefined' ? houseCinema : root.houseCinema;
    if (cinema && cinema.standUp) cinema.standUp();
    emit('house:seat-denied');
  }

  const nameOf = id => (peers.get(id) && peers.get(id).name) || '其他人';

  function emit(type) {
    if (typeof CustomEvent === 'function' && root.dispatchEvent) root.dispatchEvent(new CustomEvent(type));
  }

  function sendCinemaState(payload) {
    if (!payload || !['none', 'file', 'site', 'live'].includes(payload.mode) || !canControlCinema()) return false;
    const mode = payload.mode;
    if (mode === 'live' && !canStreamCinema()) return false;
    const pos = Number.isFinite(Number(payload.pos)) ? Math.max(0, Number(payload.pos)) : 0;
    const rate = Number.isFinite(Number(payload.rate)) ? Math.max(0.5, Math.min(2, Number(payload.rate))) : 1;
    let src = '';
    let title = '';
    let playing = !!payload.playing;
    if (mode === 'none') {
      playing = false;
    } else if (mode === 'file') {
      // Never leak file paths, blob URLs or extensions in file mode.
      const base = String(payload.title || '').split(/[\\/]/).pop().replace(/\.[a-z0-9]{2,5}$/i, '');
      title = clean(base, 120);
    } else if (mode === 'site') {
      const p = protocol();
      src = p && p.sanitizeMediaUrl ? p.sanitizeMediaUrl(String(payload.src || '')) : '';
      if (!/^https?:\/\//i.test(src)) return false;
      title = clean(payload.title, 120);
    } else if (mode === 'live') {
      // Live screen share: only a title, no timeline and never a URL.
      title = clean(payload.title, 120) || '房主的屏幕';
      return send({ type: 'cinema_state', mode, src: '', title, playing: true, pos: 0, rate: 1,
        ...(guestForcedLive && { forced: true }) });
    }
    return send({ type: 'cinema_state', mode, src, title, playing, pos, rate, ...(mode === 'site' && payload.takeover === true && { takeover: true }) });
  }

  const canControlCinema = () => isHost() || (isOnline() && relayHasTables && cinemaShared && allowedRooms.includes('影院'));
  // Who may put their own picture (a film, the Shared TV, a tab) on the cinema's screen: the host from anywhere,
  // a guest with the remote while standing in the cinema.
  const canStreamCinema = () => isHost() || (isGuest() && canControlCinema() && String(lastState?.room ?? '') === CINEMA_ROOM);
  function setCinemaSharedControl(on) {
    if (!isHost() || !send({ type: 'cinema_control_policy', allowGuests: !!on })) return false;
    cinemaShared = !!on;
    return true;
  }

  // ------------------------------------------------------------ per frame

  function tickCinema() {
    const t = Date.now();
    if (!isOnline() || !sync() || t - lastCinemaTick < 240) return;
    lastCinemaTick = t;
    sync().tick();
    tickTvShare();
    tickFilmShare();
    stereoApi()?.tickJukebox?.();
    renderVoice();   // the share button follows the film / site on the wall right away
  }

  // Height of this player's jump above the floor, to the centimetre.
  function jumpHeight(state) {
    const y = state.y ?? (typeof kid !== 'undefined' ? kid.jumpY : 0);
    return Number.isFinite(y) ? Math.round(Math.max(0, Math.min(8, y)) * 100) / 100 : 0;
  }

  function sendPresence(state) {
    const room = String(state.room ?? '');
    if (isGuest() && !allowedRooms.includes(room)) {
      if (warnedRoom !== room) toast('这个房间房主暂未开放，朋友看不到你');
      warnedRoom = room;
      return;
    }
    warnedRoom = '';
    const t = Date.now();
    const clamp = (v, max) => Math.max(-max, Math.min(max, Number.isFinite(v) ? v : 0));
    const next = {
      room, x: clamp(state.x, 160), z: Math.max(-60, Math.min(80, Number.isFinite(state.z) ? state.z : 0)),
      yaw: Number.isFinite(state.yaw) ? state.yaw : 0,
      moving: !!state.moving, seatId: SEATS.includes(state.seatId) ? state.seatId : null,
      sub: subFor(room),
      // The hall floor: 2F balcony / bridges = 1, everything else = 0.
      lv: (state.lv ?? (typeof kid !== 'undefined' ? kid.level : 0)) === 1 ? 1 : 0,
      ps: state.ps === 1 || state.ps === 2 ? state.ps : 0, pn: state.pn ? 1 : 0,
      y: jumpHeight(state),
    };
    const host = typeof window !== 'undefined' ? window : globalThis;
    const hat = Number(host.houseChristmas?.currentOutfit?.() || 0);
    if (Number.isInteger(hat) && hat > 0) next.hat = Math.min(4, hat);
    const changed = !lastPresence || lastPresence.room !== next.room || lastPresence.sub !== next.sub
      || lastPresence.moving !== next.moving || lastPresence.seatId !== next.seatId || lastPresence.lv !== next.lv
      || lastPresence.ps !== next.ps || lastPresence.pn !== next.pn || lastPresence.hat !== next.hat
      || (lastPresence.y > 0) !== (next.y > 0);                 // took off or landed
    // A change of state leaves at once; steady walking goes out at 20 Hz.
    // A jump on the spot is movement too.
    const wait = changed ? 0 : next.moving || lastPresence.y !== next.y ? 50 : 500;
    if (t - lastSentAt < wait) return;
    const message = { type: 'presence', seq: seq++, ...next };
    // Friends with a direct channel get it there. The relay still hears every change, everything while anyone
    // is without one, and once a second otherwise, so that what it lets each friend see stays true.
    const direct = rtc()?.sendPose?.(JSON.stringify({ v: 1, ...message }), id => mayPose(id, room)) || [];
    const covered = direct.length > 0 && [...peers.keys()].every(id => direct.includes(id));
    if (!changed && covered && t - lastRelayAt < 1000) {
      lastSentAt = t;
      lastPresence = next;
      return;
    }
    if (send(message)) {
      lastSentAt = lastRelayAt = t;
      lastPresence = next;
    }
  }

  // The relay's rule about who may see where someone is, kept on the direct path too: never a private room;
  // the host sends a guest only rooms open to that guest; guests send each other only the rooms always open.
  function mayPose(id, room) {
    const never = protocol()?.NEVER_SHARED || [];
    if (!room || never.includes(room) || !peers.has(id)) return false;
    if (!isHost() && peers.get(id).role === 'host') return true;
    return BASE_ROOMS.includes(room) || (isHost() && peerAllowedRooms(id).includes(room));
  }

  // Both paths can carry the same position, and either can be late: only the newest moves a friend. The relay's
  // blanked position ("they are somewhere you may not see") always counts.
  function applyPose(msg, relayed) {
    if (Number.isInteger(msg.seq)) {
      const last = poseSeq.get(msg.peerId) ?? -1;
      // The relay repeats its last number when it re-issues a position under new permissions, so a tie from
      // the relay still applies.
      if (relayed ? msg.seq < last && msg.room !== '' : msg.seq <= last) return;
      poseSeq.set(msg.peerId, Math.max(last, msg.seq));
    }
    if (avatars()) avatars().applyPresence(msg);
  }
  function onDirectPose(id, data) {
    if (!isOnline() || !peers.has(id)) return;
    const checked = protocol()?.validateClientMessage?.({ ...data, v: 1 });
    if (!checked?.ok || checked.msg.type !== 'presence') return;
    const never = protocol().NEVER_SHARED || [];
    if (never.includes(checked.msg.room)) return;
    const { v, type, ...pose } = checked.msg;
    applyPose({ ...pose, peerId: id }, false);
  }

  function tick(dt, state) {
    if (!state) return;
    lastState = state;
    if (!isOnline()) return;
    rtc()?.refreshVoiceGate?.();      // before anything is said in the room just entered
    sendPresence(state);
    tickCinema();
    tickLive(state.room);
    tickPet(state.room);
    tickCat();
    if (avatars()) avatars().syncOverlay(state.vp, state.vw, state.vh, state.room, subFor(String(state.room ?? '')));
  }

  // ------------------------------------------------------------ live screen share (guest side)

  // Keep the host's live stream synced on BOTH the 3D Cinema screen AND the 3D Network Room screen!
  function tickLive(room) {
    pickLive();
    const cinema = cinemaApi();
    const web = webRoomApi();
    const inCinema = room === CINEMA_ROOM;
    const inWeb = room === WEB_ROOM;
    const liveActive = !!liveRemote && (!sync() || !sync().isLive || sync().isLive());
    const title = (sync() && sync().liveTitle && sync().liveTitle()) || (isHost() ? '朋友的屏幕' : '房主的屏幕');

    if (cinema && cinema.openLiveStream) {
      const showing = !!(cinema.isLiveStreaming && cinema.isLiveStreaming());
      if (inCinema !== (liveRoom === CINEMA_ROOM)) liveDismissed = false;
      if (inCinema && liveRoom === CINEMA_ROOM && liveRemote && !showing && liveRemote.shown) liveDismissed = true;
      const wanted = liveActive && inCinema && !liveDismissed;
      if (wanted && !showing) {
        liveRemote.shown = cinema.openLiveStream(liveRemote.stream, title);
      } else if (!wanted && showing) {
        cinema.closeLiveStream();
        if (liveRemote) liveRemote.shown = false;
      }
    }
    if (web && web.openLiveStream) {
      const showingWeb = !!(web.isLiveStreaming && web.isLiveStreaming());
      // A guest's picture belongs to the cinema: it never takes over the page someone has open here.
      const wantedWeb = liveActive && inWeb && peers.get(liveRemote.peerId)?.role === 'host';
      if (wantedWeb && !showingWeb) web.openLiveStream(liveRemote.stream, title);
      else if (!wantedWeb && showingWeb) web.closeLiveStream();
    }
    liveRoom = room;
  }

  // Every picture a friend is sending. Which one is on screen is the relay's word (cinema state 'live' and its
  // controller), never the sender's: the relay only names someone who may show a picture.
  const remoteScreens = new Map();
  function liveSource() {
    const by = sync()?.liveBy?.() || '';
    if (by) return remoteScreens.has(by) ? by : null;
    for (const id of remoteScreens.keys()) if (peers.get(id)?.role === 'host') return id;
    return null;
  }
  function closeLiveScreens() {
    const cinema = cinemaApi(), web = webRoomApi();
    if (cinema?.closeLiveStream && (!cinema.isLiveStreaming || cinema.isLiveStreaming())) cinema.closeLiveStream();
    if (web?.closeLiveStream && (!web.isLiveStreaming || web.isLiveStreaming())) web.closeLiveStream();
  }
  // One picture at a time: the old one leaves both screens before the next can be shown.
  function pickLive() {
    const id = liveSource(), stream = id ? remoteScreens.get(id) : null;
    if ((liveRemote ? liveRemote.stream : null) === stream) return;
    if (liveRemote) closeLiveScreens();
    liveRemote = stream ? { peerId: id, stream, shown: false } : null;
    liveDismissed = false;
  }

  function onRemoteStream(fromPeerId, stream) {
    if (!peers.has(fromPeerId) || !stream) return;
    remoteScreens.set(fromPeerId, stream);
    if (lastState) tickLive(lastState.room); else pickLive();
  }

  function onRemoteStreamEnd(fromPeerId) {
    if (remoteScreens.delete(fromPeerId)) pickLive();
  }

  function sendWebRoomState(url, title) {
    // Shared TV already shows guests the live page: a URL would open a second TV with double sound.
    if (!isHost() || tvShare) return false;
    const p = protocol();
    const cleanUrl = p && p.sanitizeMediaUrl ? p.sanitizeMediaUrl(String(url || '')) : '';
    return send({ type: 'webroom_state', url: cleanUrl, title: clean(title, 120) });
  }

  function sendStereoState(payload) {
    if (!isHost() || !payload || typeof payload !== 'object') return false;
    const p = protocol();
    const source = ['none', 'netease', 'music', 'local'].includes(payload.source) ? payload.source : 'none';
    const cleanUrl = source === 'netease' && p && p.sanitizeMediaUrl
      ? p.sanitizeMediaUrl(String(payload.url || '')) : '';
    const pos = Number.isFinite(Number(payload.pos)) ? Math.max(0, Number(payload.pos)) : 0;
    const dur = Number.isFinite(Number(payload.dur)) ? Math.max(0, Number(payload.dur)) : 0;
    const rateRaw = Number.isFinite(Number(payload.rate)) ? Number(payload.rate) : 1;
    const rate = Math.max(0.5, Math.min(2, rateRaw));
    const lyricWindow = Array.isArray(payload.lyricWindow)
      ? payload.lyricWindow.slice(0, 7).map(line => clean(line, 120))
      : [];
    const lyricActiveRaw = Number.isInteger(payload.lyricActive) ? payload.lyricActive : -1;
    const lyricActive = lyricActiveRaw >= 0 && lyricActiveRaw < lyricWindow.length ? lyricActiveRaw : -1;
    return send({
      type: 'stereo_state',
      source,
      url: cleanUrl,
      title: clean(payload.title, 120),
      artist: clean(payload.artist, 120),
      playing: !!payload.playing,
      pos,
      dur,
      rate,
      lyricWindow,
      lyricActive,
    });
  }

  // ------------------------------------------------------------ shared jukebox

  const musicBridge = () => root.houseMusicBridge;
  const isMusicBroadcasting = () => !!musicShare;
  const musicShareKind = () => (musicShare ? musicShare.kind : '');
  const getSongQueue = () => jukeboxQueue.map(item => ({ ...item }));

  function jukeboxChanged() {
    stereoApi()?.refreshJukebox?.();
    refreshJukeboxPanel();
  }

  function cleanSong(item) {
    if (!item || typeof item.id !== 'string') return null;
    const url = typeof item.url === 'string' && /^https:\/\/(?:[a-z0-9-]+\.)*music\.163\.com(?:[/?#]|$)/i.test(item.url)
      && item.url.length <= 512 ? item.url : '';
    const query = clean(item.query, 120);
    if (!query && !url) return null;
    return { id: clean(item.id, 40), fromPeerId: clean(item.fromPeerId, 40), fromName: clean(item.fromName, 24) || '朋友', query, url,
      ts: Number.isFinite(item.ts) ? item.ts : 0 };
  }
  const cleanQueue = list => (Array.isArray(list) ? list.slice(-12).map(cleanSong).filter(Boolean) : []);
  const songName = item => item.query || '网易云链接';

  // A pasted share text carries its link inside: take the link out, keep the words as the title.
  function requestSong(query, url) {
    if (!isOnline()) return false;
    let words = String(query ?? ''), link = String(url ?? '');
    const found = /https?:\/\/(?:[a-z0-9-]+\.)*music\.163\.com[^\s，。！？"'<>）)】]*/i.exec(words);
    if (found) {
      if (!link) link = found[0];
      words = words.replace(found[0], ' ');
    }
    link = link.replace(/^http:\/\//i, 'https://');
    const message = { type: 'stereo_request', query: clean(words, 120), url: link };
    const checked = protocol()?.validateClientMessage?.({ v: 1, ...message });
    if (checked && !checked.ok) return false;
    return send(checked ? { type: 'stereo_request', query: checked.msg.query, url: checked.msg.url } : message);
  }

  function queueOp(op, id) {
    if (!isHost()) return false;
    return send({ type: 'stereo_queue_op', op, id: String(id ?? '') });
  }
  const removeQueuedSong = id => queueOp('remove', id);
  const clearSongQueue = () => queueOp('clear', '');
  // The song leaves the list only once the hall's screen has really taken it.
  function playQueuedSong(id) {
    const item = jukeboxQueue.find(song => song.id === id);
    if (!isHost() || !item) return false;
    if (stereoApi()?.playRequest?.({ ...item }) === false) return false;
    return queueOp('play', id);
  }

  async function startMusicBroadcast() {
    const r = rtc();
    if (!isHost() || !r?.startMusicStream || musicPending) return false;
    const source = stereoApi()?.broadcastSource?.() || '';
    if (!source) return false;
    const kind = source === 'local' ? 'local' : 'tap';
    if (musicShare && musicShare.kind === kind) {
      if (kind === 'tap') musicBridge()?.setSource?.(source);
      return true;
    }
    const gen = ++musicGen, room = roomGen;
    let stream = null, handle = null;
    musicPending = true;
    try {
      if (kind === 'local') stream = stereoApi()?.getBroadcastStream?.() || null;
      else {
        handle = await musicBridge().start({ source, onEnd: () => { if (gen === musicGen) stopMusicBroadcast(); } });
        stream = handle?.stream || null;
      }
    } catch { stream = null; } finally { musicPending = false; }
    // The room closed, or a stop was pressed, while the Mac was opening the tap.
    const current = gen === musicGen && room === roomGen && isHost();
    if (!current || !stream || !r.startMusicStream(stream, { ownsTracks: false, onStop: handle ? () => handle.stop() : null })) {
      handle?.stop();
      return false;
    }
    musicShare = { kind };
    jukeboxChanged();
    return true;
  }

  function stopMusicBroadcast() {
    musicGen++;
    const was = !!musicShare;
    musicShare = null;
    if (musicPending) musicBridge()?.stop?.();
    rtc()?.stopMusicStream?.();
    if (was) jukeboxChanged();
    return was;
  }

  // 手持低音炮: off by default, the host's to switch; the music then follows them instead of filling the hall.
  const isBoombox = () => isHost() && !!rtcState?.boombox;
  function setBoombox(on) {
    if (!isHost() || !rtc()?.setBoombox) return false;
    rtc().setBoombox(!!on);
    jukeboxChanged();
    return isBoombox();
  }
  // A guest's hall stage hears who carries the music, if anyone does.
  function syncBoombox(state) {
    const host = isGuest() && state ? state.remotePeers.find(p => p.boombox && peers.get(p.peerId)?.role === 'host') : null;
    if (stereoApi()?.setHostBoombox?.(host ? host.peerId : '')) refreshJukeboxPanel();
  }

  function onRemoteMusic(fromPeerId, stream) {
    if (peers.get(fromPeerId)?.role !== 'host' || !stream) return;
    syncBoombox(rtc()?.state?.());          // first, so it never starts in the wrong place
    stereoApi()?.attachRemoteStream?.(stream);
    refreshJukeboxPanel();
  }
  function onRemoteMusicEnd() {
    stereoApi()?.attachRemoteStream?.(null);
    refreshJukeboxPanel();
  }

  // The panel's status line and queue are redrawn in place, so a half-typed request is never wiped.
  function refreshJukeboxPanel() {
    const panel = ui?.juke;
    if (!panel || !isOnline()) return;
    const state = stereoApi()?.jukeboxState?.() || {};
    const status = isHost()
      ? (musicShare ? `📡 正在广播 256k 立体声 · 已向 ${peers.size} 位好友广播`
        : state.auto === false ? '广播已关闭' : '大厅放歌时会自动广播给朋友')
      : state.listening ? (state.yielded ? '你正在听自己的音乐，房主点歌机已静音'
        : state.boombox ? '🔊 房主正拿着低音炮，走近听更清楚' : '🎧 正在收听房主 256k 立体声 · 6.1 声场')
        : '房主放歌时会自动在大厅响起';
    if (panel.status.textContent !== status) panel.status.textContent = status;
    if (panel.toggle) panel.toggle.checked = state.auto !== false;
    if (panel.boombox) panel.boombox.checked = isBoombox();
    if (panel.back) panel.back.hidden = !(state.listening && state.yielded);
    const rows = jukeboxQueue.map(item => el('li', { className: 'mp-song' }, [
      el('span', { text: `${songName(item)} · ${item.fromName}` }),
      isHost() && button('▶ 播放', () => playQueuedSong(item.id), 'mp-primary'),
      isHost() && button('✕', () => removeQueuedSong(item.id), 'mp-danger'),
    ]));
    panel.list.replaceChildren(...rows);
    panel.clear && (panel.clear.hidden = !jukeboxQueue.length);
  }

  function jukeboxSection() {
    const input = el('input', { type: 'text', maxLength: 512, value: songDraft, placeholder: '输入歌名/歌手或网易云链接…',
      autocomplete: 'off', 'aria-label': '点歌', oninput: () => { songDraft = input.value; } });
    const submit = () => {
      if (!input.value.trim()) return;
      if (requestSong(input.value)) { input.value = songDraft = ''; toast('🎵 已点歌'); }
      else toast('点歌没有发出去：请输入歌名或网易云链接');
    };
    input.addEventListener('keydown', event => {
      if ((event.code === 'Enter' || event.code === 'NumpadEnter') && !event.isComposing && event.keyCode !== 229) submit();
    });
    const panel = ui.juke = { status: el('p', { className: 'mp-muted', role: 'status' }), list: el('ul', { className: 'mp-songs' }),
      toggle: null, boombox: null, back: null, clear: null };
    let control = null, carry = null;
    if (isHost()) {
      panel.toggle = el('input', { type: 'checkbox', onchange: () => {
        stereoApi()?.setJukeboxBroadcast?.(panel.toggle.checked);
        refreshJukeboxPanel();
      } });
      control = el('label', { className: 'mp-check' }, [panel.toggle, el('span', { text: '📡 全房广播 256k 立体声' })]);
      panel.boombox = el('input', { type: 'checkbox', onchange: () => setBoombox(panel.boombox.checked) });
      carry = el('label', { className: 'mp-check' }, [panel.boombox, el('span', { text: '🔊 手持低音炮（音乐跟着你走）' })]);
      panel.clear = button('清空点歌单', clearSongQueue);
    } else {
      panel.back = button('切回房主点歌机', () => { stereoApi()?.useHostJukebox?.(); refreshJukeboxPanel(); }, 'mp-primary');
    }
    const section = el('section', { className: 'mp-group mp-jukebox' }, [
      el('h3', { text: '🎵 大厅共享点歌机' }),
      panel.status,
      control || panel.back,
      carry,
      el('div', { className: 'mp-join' }, [input, button('点歌', submit)]),
      panel.list,
      panel.clear,
    ]);
    refreshJukeboxPanel();
    return section;
  }

  // ------------------------------------------------------------ co-op

  function allowBurst(kind, windowMs, max) {
    const t = Date.now();
    rates[kind] = rates[kind].filter(at => t - at < windowMs);
    if (rates[kind].length >= max) return false;
    rates[kind].push(t);
    return true;
  }

  function sendPianoNote(n, vel) {
    if (!isOnline() || !Number.isInteger(n) || n < -12 || n > 24) return false;
    const room = lastState ? String(lastState.room ?? '') : '';
    if (room !== MUSIC_ROOM || !canEnterRoom(MUSIC_ROOM)) return false;
    if (!allowBurst('piano', 1000, 25)) return false;
    const v = Number.isFinite(Number(vel)) ? Math.max(0.1, Math.min(1, Number(vel))) : 0.9;
    return send({ type: 'piano_note', key: n, vel: Math.round(v * 100) / 100 });
  }

  // The study's game table (study-chess.js): sit, stand, mode, move, undo, reset. The relay is the referee.
  function sendChessAction(action) {
    if (!isOnline() || !action || !allowedRooms.includes(CHESS_ROOM)) return false;
    if (String(lastState?.room ?? '') !== CHESS_ROOM || !allowBurst('chess', 1000, 6)) return false;
    return send({ ...action, type: 'chess_action' });
  }

  function sendPetCat(room) {
    if (!isOnline()) return false;
    const r = clean(room ?? (lastState && lastState.room), 24);
    if (!r || !canEnterRoom(r)) return false;
    if (!allowBurst('pet', 5000, 3)) return false;
    return send({ type: 'pet_cat', room: r });
  }

  // companion.js has no event for petting, so watch its debug snapshot for the rising edge.
  function tickPet(room) {
    const t = Date.now();
    if (t - lastPetCheck < 200) return;
    lastPetCheck = t;
    const cat = typeof companion !== 'undefined' ? companion : root.companion;
    if (!cat || typeof cat.debug !== 'function') return;
    let petting = false;
    try { petting = !!cat.debug().petting; } catch { return; }
    if (petting && !wasPetting) sendPetCat(room);
    wasPetting = petting;
  }

  // ------------------------------------------------------------ holiday hats and the shared Tuanzi

  // A thrown, taken or unwrapped outfit. The house calls the field `type`; the wire calls it `kind`.
  function sendXmasHat(ev) {
    if (!isOnline() || !ev || typeof ev !== 'object') return false;
    const { type: kind, ...rest } = ev;
    const message = { type: 'xmas_hat', ...rest, kind };
    const p = protocol();
    if (p?.validateClientMessage && !p.validateClientMessage({ v: 1, ...message }).ok) return false;
    return send(message);
  }

  const companionApi = () => (typeof companion !== 'undefined' ? companion : root.companion);
  let lastCatAt = 0, lastCatSig = '';
  // Host only: where Tuanzi is, about four times a second and only when something changed.
  function tickCat() {
    if (!isHost() || !peers.size) return;
    const t = Date.now();
    if (t - lastCatAt < 250) return;
    lastCatAt = t;
    const state = companionApi()?.exportState?.();
    if (!state) return;
    const never = protocol()?.NEVER_SHARED || [];
    const next = never.includes(state.room) ? { room: '', x: 0, z: 0, y: 0, face: 0, petting: false } : state;
    const sig = JSON.stringify(next);
    if (sig !== lastCatSig && send({ type: 'cat_state', ...next })) lastCatSig = sig;
  }

  function takePostcard() {
    const c = coop();
    if (!c || !isOnline()) return;
    const room = lastState ? String(lastState.room ?? '') : '';
    const names = [myName || '我'];
    for (const [id, peer] of peers) {
      const where = avatars() && avatars().peerRoom ? avatars().peerRoom(id) : room;
      if (where === room) names.push(peer.name);
    }
    let movieTitle = '';
    if (room === CINEMA_ROOM) {
      const s = sync();
      const cinema = cinemaApi();
      movieTitle = (s && s.liveTitle && s.liveTitle()) || '';
      if (!movieTitle && cinema && cinema.currentTitle) {
        movieTitle = String(cinema.currentTitle() || '').split(/[\\/]/).pop().replace(/\.[a-z0-9]{2,5}$/i, '');
      }
    }
    if (c.capturePostcard({ room, peers: names, movieTitle: clean(movieTitle, 60) })) toast('📸 咔嚓！合影已保存到本机');
  }

  // ------------------------------------------------------------ voice

  function startRtc(rtcConfig) {
    const r = rtc();
    if (!r) return;
    rtcConfigKept = rtcConfig || null;
    rtcHostKnown = isHost() || !!hostPeerId();
    r.configure(rtcConfigKept, {
      peerId, hostPeerId: isHost() ? '' : hostPeerId() || '', role, send, mayHear, canShare: canStreamCinema,
      onStateChange: onRtcState,
      onRemoteStream, onRemoteStreamEnd, onRemoteMusic, onRemoteMusicEnd,
      // 'house-photos' DataChannel: photos go peer to peer, never through the relay.
      onDataOpen: (id, channel) => photoCall('onDataOpen', id, channel),
      onDataMessage: (id, data) => photoCall('onDataMessage', id, data),
      onDataClose: id => photoCall('onDataClose', id),
    });
    r.onPose?.(onDirectPose);
    r.syncPeers([...peers.keys()]);
  }

  // The host's microphone never leaves a private room, or reaches a guest not let into the room.
  function mayHear(id) {
    if (!isHost()) return true;
    const room = lastState ? String(lastState.room ?? '')
      : String(typeof currentRoomName === 'function' ? currentRoomName() ?? '' : '');
    const never = protocol()?.NEVER_SHARED || [];
    if (!room || never.includes(room)) return false;
    return BASE_ROOMS.includes(room) || peerAllowedRooms(id).includes(room);
  }

  // Someone keys their walkie-talkie: say who, at most once every six seconds each.
  const calling = new Set(), calledAt = new Map();
  function radioCalls(state) {
    for (const p of state.remotePeers) {
      const tx = !!(p.radio && p.speaking && !p.muted);
      if (!tx) { calling.delete(p.peerId); continue; }
      if (calling.has(p.peerId)) continue;
      calling.add(p.peerId);
      const t = Date.now();
      if (t - (calledAt.get(p.peerId) ?? -Infinity) < 6000) continue;
      calledAt.set(p.peerId, t);
      root.houseAlerts?.push({ kind: 'radio', id: 'radio:' + p.peerId, text: `📻 ${nameOf(p.peerId)} 正在呼叫`, ttl: 3500 });
    }
  }

  const radioOn = () => !!(rtcState && rtcState.radio);
  function toggleRadio() {
    const r = rtc();
    if (!isOnline() || !r || !r.toggleRadio) return false;
    const on = r.toggleRadio();
    root.houseAlerts?.push({ kind: 'radio', id: 'radio-mode', text: on ? '📻 已切换对讲机频道' : '🎧 已切换 3D 空间语音', ttl: 2200 });
    renderVoice();
    return true;
  }
  function toggleRadioFilter() {
    const sv = root.houseSpatialVoice;
    if (!sv) return false;
    sv.setRadioFilter(!sv.radioFilter());
    renderVoice();
    return true;
  }

  // A small corner pill while this player's own microphone is really going out.
  function renderSelfSpeak() {
    if (!ui?.selfSpeak) return;
    const s = rtcState, sending = isOnline() && !!s && !!(s.ptt || (s.micOpen && s.speaking));
    ui.selfSpeak.hidden = !sending;
    if (sending) {
      const text = s.radio ? '📻 对讲中' : '🔊 正在说话';
      if (ui.selfSpeak.textContent !== text) ui.selfSpeak.textContent = text;
    }
  }
  const voiceListeners = new Set();
  const onVoice = fn => subscribe(voiceListeners, fn);

  function onRtcState(state) {
    rtcState = state;
    if (avatars() && avatars().setPeerRtc && state) {
      for (const p of state.remotePeers) avatars().setPeerRtc(p.peerId, p);
    }
    if (state) { radioCalls(state); syncBoombox(state); }
    if (state && wasSharing && !state.sharing && sync() && sync().broadcastLiveStop) sync().broadcastLiveStop();
    wasSharing = !!(state && state.sharing);
    if (!wasSharing) { filmShare = null; tvShare = null; }
    if (musicShare && state && state.musicSharing === false) musicShare = null;   // the track ended under us
    renderVoice();
    render();
    renderSelfSpeak();
    notifyTable(voiceListeners, state);
  }

  // ------------------------------------------------------------ host share modes

  function cinemaVideoEl() {
    return typeof document !== 'undefined' && document.getElementById ? document.getElementById('cinemaVideo') : null;
  }

  // A film the host picked from disk (blob:/file:), never a URL or a guest's live stream.
  function localFilmSrc(video) {
    const src = video ? String(video.currentSrc || video.src || '') : '';
    return /^(blob|file):/i.test(src) ? src : '';
  }

  function localFilm() {
    const video = cinemaVideoEl();
    return video && localFilmSrc(video) ? video : null;
  }

  // YouTube / Bilibili / Douyin / Vimeo on the host's cinema wall already sync on their own.
  function onlineSiteSynced() {
    const s = sync();
    const kind = s && s.hostSiteKind ? s.hostSiteKind() : '';
    if (!AUTO_SYNC_KINDS.includes(kind)) return false;
    const cinema = cinemaApi();
    if (!cinema || !cinema.isSiteOnWall) return true;
    return !!(cinema.isSiteOnWall() || (cinema.isOpen && cinema.isOpen()));
  }

  // ------------------------------------------------------------ Shared TV (Mac app host)

  const tvSupported = () => {
    const b = tvBridge();
    try { return !!(b && b.supported && b.supported()); } catch { return false; }
  };

  // The host's open native TV page (cinema wall or network room), even a homepage with no video yet.
  function tvScreen() {
    const cinema = cinemaApi();
    if (cinema && cinema.hasNativeStream && cinema.hasNativeStream()) {
      // A page that only follows a friend's film is theirs to share, not ours.
      if (cinema.isRemoteStream?.() && sync()?.isController?.() === false) return null;
      return { title: cinema.currentStreamTitle ? cinema.currentStreamTitle() : '' };
    }
    if (!isHost()) return null;                          // guests show pictures in the cinema only
    const web = webRoomApi();
    if (web && web.hasNativeScreen && web.hasNativeScreen()) {
      return { title: web.currentStreamTitle ? web.currentStreamTitle() : '' };
    }
    return null;
  }

  const tvAvailable = () => canStreamCinema() && tvSupported() && !!tvScreen();

  function tvTitle(screen) {
    const raw = String((screen && screen.title) || '').replace(/^\(\d+\)\s*/, '')
      .replace(/(?:\s+-\s+YouTube|_哔哩哔哩_bilibili|\s*[-–—]\s*抖音|\s+on\s+Vimeo)$/i, '');
    return clean(raw, 120) || (isHost() ? '房主的电视' : '朋友的电视');
  }

  async function startTvShare(auto) {
    const r = rtc(), b = tvBridge();
    if (!r || !b || typeof r.startExternalStream !== 'function' || tvPending || tvShare || !canStreamCinema()) return false;
    const study = typeof houseStudy !== 'undefined' ? houseStudy : null;
    if (study && (study.isOpen() || study.holdsWall())) return false;   // never share the study's screen
    const screen = tvScreen();
    if (!screen) {
      if (!auto) toast('先在影院或网络房打开一个网页电视（B站 / YouTube / 抖音都行）');
      return false;
    }
    if (rtcState && rtcState.sharing) r.stopScreenShare();   // a local film stream gives way to the TV
    tvPending = true;
    const gen = roomGen;
    const startGen = ++tvStartGen;
    const owner = {};
    let handle = null;
    try {
      handle = await b.start({
        hd: videoQuality() === 'hd',
        onEnd: () => { if (tvShare && tvShare.owner === owner && rtc()) rtc().stopScreenShare(); },
      });
    } catch { handle = null; } finally { tvPending = false; }
    if (!handle) {
      tvFailAt = Date.now();
      if (!auto) toast('⚠️ 共享电视没有启动成功，请稍后再试');
      renderVoice();
      return false;
    }
    // The TV closed, the room ended/reconnected, a stop was pressed, or host already switched to DIRECT.
    if (gen !== roomGen || startGen !== tvStartGen || !canStreamCinema() || !tvScreen()
      || (rtcState && rtcState.sharing) || (auto && (tvManualStop || isDirectCandidate()))) {
      handle.stop();
      return false;
    }
    if (!r.startExternalStream(handle.stream, 'tv', () => handle.stop())) {
      handle.stop();
      tvFailAt = Date.now();
      if (!auto) toast('⚠️ 共享电视没有启动成功，请稍后再试');
      renderVoice();
      return false;
    }
    const title = tvTitle(tvScreen() || screen);
    tvShare = { title, handle, owner };
    tvManualStop = false;
    tvFailAt = 0;
    if (sync() && sync().broadcastLive) sync().broadcastLive(title);
    toast(auto
      ? `📺 已把你的电视实时共享给朋友：《${title}》（点「🔴 停止共享电视」可关闭）`
      : `📺 正在共享电视给朋友：《${title}》`);
    renderVoice();
    return true;
  }

  function stopTvShare(manual) {
    tvStartGen++;
    if (manual) tvManualStop = true;
    const r = rtc();
    const live = tvShare;
    tvShare = null;
    // Clear any cached URL-sync state so stopping Shared TV never resurrects an old iframe URL on guests.
    if (sync() && sync().broadcastStop) sync().broadcastStop();
    if (r && rtcState && rtcState.sharing && rtcState.shareKind === 'tv') r.stopScreenShare();
    else if (live && live.handle) live.handle.stop();
    renderVoice();
  }

  // The study opened: end a running or starting Shared TV and keep it from restarting by itself.
  function stopShareForPrivacy() {
    if (!tvShare && !tvPending && !(rtcState && rtcState.sharing && rtcState.shareKind === 'tv')) return false;
    stopTvShare(true);
    toast('已结束电视共享：书房内容不会分享给任何人');
    return true;
  }

  // LIVE -> DIRECT: tear the Shared TV down WITHOUT broadcasting a stop; the hand-off already
  // told guests the next state (mode: 'site'), so they never see a blank 'none' in between.
  function stopTvShareSilent() {
    tvStartGen++;
    const r = rtc();
    const live = tvShare;
    tvShare = null;
    if (sync() && sync().stopLiveSilent) sync().stopLiveSilent();
    if (r && rtcState && rtcState.sharing && rtcState.shareKind === 'tv') r.stopScreenShare();
    else if (live && live.handle) live.handle.stop();
    renderVoice();
  }

  // Cinema wall only (the Network Room always stays live): native page + 📺 满屏 ON + a
  // YouTube / Bilibili / Vimeo video page, and no guest asked for the live picture.
  function isDirectCandidate() {
    if (!canStreamCinema() || guestForcedLive) return false;
    const cinema = cinemaApi(), s = sync();
    if (!cinema || !s || typeof s.isDirectEligible !== 'function') return false;
    if (!(cinema.hasNativeStream && cinema.hasNativeStream())) return false;
    return !!s.isDirectEligible(cinema.currentStreamUrl ? cinema.currentStreamUrl() : '');
  }

  // Host: Shared TV owns (or is about to own, e.g. the ~250 ms start-up window) the screen, so
  // cinema-sync must not publish URL state that would flash a stale site banner on guests.
  function isTvHandlingSite() {
    if (!tvAvailable() || tvManualStop) return false;
    if (!rtcState || !rtcState.supported) return false;
    if (!tvShare && tvFailAt && Date.now() - tvFailAt < TV_RETRY_MS) return false;   // fall back to URL sync
    return !isDirectCandidate();
  }

  // Is the host's TV playing a video right now? Unknown (no player report) counts as moving,
  // except on the cinema wall where a missing report means a homepage / non-video page.
  function screenPlaying() {
    const cinema = cinemaApi();
    if (cinema && cinema.hasNativeStream && cinema.hasNativeStream()) {
      const m = cinema.currentStreamMedia ? cinema.currentStreamMedia() : null;
      return !!(m && !m.paused);
    }
    return true;
  }

  function handOffToDirect() {
    const cinema = cinemaApi(), s = sync();
    if (!cinema || !s || typeof s.liveToSite !== 'function') return false;
    const url = cinema.currentStreamUrl ? cinema.currentStreamUrl() : '';
    const title = tvTitle({ title: cinema.currentStreamTitle ? cinema.currentStreamTitle() : '' });
    const media = cinema.currentStreamMedia ? cinema.currentStreamMedia() : null;
    if (!s.liveToSite(url, title, media)) return false;   // the site state goes out FIRST
    stopTvShareSilent();
    toast('✨ 本地原画同步：朋友各自播放原画（回到首页自动切回远端直播串流）');
    return true;
  }

  // Whoever works the remote answers the two requests below: the host, or the guest showing the film.
  const answersRequests = () => isOnline() && canStreamCinema() && (sync()?.isController?.() ?? isHost());

  // Ask whoever shows the film to switch back to the Shared TV live picture.
  function requestLiveTv() {
    if (!isOnline() || answersRequests() || !allowRate('emote')) return false;
    if (!send({ type: 'emote', kind: 'tvlive' })) return false;
    toast('📡 已请求远端直播串流…');
    return true;
  }

  // Guest: ask the host to go back to each side playing the original.
  function requestDirect() {
    if (!isOnline() || !allowRate('emote') || !send({ type: 'emote', kind: 'tvdirect' })) return false;
    toast('✨ 已请求切回本地原画同步…');
    return true;
  }
  let lastTvDirectReqAt = -Infinity;
  function onTvDirectRequest(msg) {
    if (!answersRequests() || !guestForcedLive || !peers.has(msg.peerId)) return;
    if (Date.now() - lastTvDirectReqAt < 5000) return;
    lastTvDirectReqAt = Date.now();
    resumeAutoDirect();
  }

  // Host: a guest pressed 📡 远端直播串流.
  // Never overrides the host's explicit manual stop, only accepts during an active DIRECT cinema session,
  // and applies a 5-second host-side cooldown against spam.
  function onTvLiveRequest(msg) {
    if (!answersRequests() || tvManualStop) return;
    if (!peers.has(msg.peerId)) return;                  // the relay echoes our own request too
    if (!isDirectCandidate()) return;
    const t = Date.now();
    if (t - lastTvLiveReqAt < 5000) return;
    lastTvLiveReqAt = t;
    if (!tvSupported()) {
      toast(`📡 ${clean(msg.name, 24) || '朋友'} 想改看直播，但这台设备不支持共享电视`);
      return;
    }
    guestForcedLive = true;
    directReadySince = 0;
    directCandidateUrl = '';
    tvFailAt = 0;
    toast('📡 朋友请求远端直播串流，已切到实时画面');
    if (tvAvailable() && !tvShare && !tvPending) startTvShare(true);
    render();
  }

  // Host: undo a 📡 request so 📺 满屏 hands off to direct HD sync again.
  function resumeAutoDirect() {
    if (isOnline() && !answersRequests()) return requestDirect();
    guestForcedLive = false;
    directReadySince = 0;
    toast('✨ 本地原画同步：YouTube / B站 / Vimeo / 抖音单条视频会自动同步');
    render();
  }

  // Host side, every ~250 ms: auto-start when a friend is here and a TV page is open,
  // follow the page title, stop the moment the TV screen closes, and switch between the
  // live picture and direct HD site sync (hybrid dual mode).
  function tickTvShare() {
    if (!tvSupported()) return;
    if (!canStreamCinema()) {
      // A guest who left the cinema, or lost the remote: their picture ends with it.
      if (tvShare || tvPending) stopTvShare(false);
      tvScreenOpen = false;
      guestForcedLive = false;
      return;
    }
    const screen = tvScreen();
    const open = !!screen;
    if (open !== tvScreenOpen) {
      tvScreenOpen = open;
      tvManualStop = false;      // closing and reopening the TV starts a fresh session
      tvFailAt = 0;
      if (!open) guestForcedLive = false;   // the host closed the TV: the next one starts fresh
    }
    const direct = open && isDirectCandidate();
    const curUrl = direct && cinemaApi()?.currentStreamUrl ? cinemaApi().currentStreamUrl() : '';
    if (!direct) {
      directReadySince = 0;
      directCandidateUrl = '';
    } else if (!directReadySince || curUrl !== directCandidateUrl) {
      directReadySince = Date.now();
      directCandidateUrl = curUrl;
    }
    const directReady = direct && Date.now() - directReadySince >= DIRECT_STABLE_MS;
    if (tvShare) {
      if (!open) {
        stopTvShare(false);
        toast('电视已关闭，共享电视已停止');
        return;
      }
      if (directReady && handOffToDirect()) return;
      const r = rtc();
      if (r && typeof r.setContentHint === 'function') r.setContentHint(screenPlaying() ? 'motion' : 'detail');
      const title = tvTitle(screen);
      if (title !== tvShare.title) {
        tvShare.title = title;
        if (sync() && sync().updateLiveTitle) sync().updateLiveTitle(title);
      }
      return;
    }
    // DIRECT: cinema-sync keeps publishing the site state on its own.
    if (direct) return;
    const s = rtcState;
    if (!open || tvManualStop || tvPending || !peers.size || !s || !s.supported) return;
    if (s.sharing && s.shareKind !== 'film') return;
    if (tvFailAt && Date.now() - tvFailAt < TV_RETRY_MS) return;
    startTvShare(true);
  }

  // tvstop | stop | tv | synced | film | tab | hidden: what the host's chat-bar share button means right now.
  function shareMode() {
    const s = rtcState;
    if (!canStreamCinema() || !s || !s.supported) return 'hidden';
    if (s.sharing) return s.shareKind === 'tv' ? 'tvstop' : 'stop';
    if (tvAvailable()) return 'tv';
    if (onlineSiteSynced()) return 'synced';
    if (localFilm()) return 'film';
    if (!isNativeApp() && s.shareSupported) return 'tab';
    return 'hidden';
  }

  function filmTitle() {
    const cinema = cinemaApi();
    const fileTitle = cinema && cinema.currentTitle
      ? String(cinema.currentTitle() || '').split(/[\\/]/).pop().replace(/\.[a-z0-9]{2,5}$/i, '') : '';
    return clean(shareTitle || fileTitle, 120) || '影院影片';
  }

  async function startFilmShare(video, auto) {
    const r = rtc();
    if (!r || !canStreamCinema() || filmSharePending || typeof r.startVideoElementShare !== 'function') return false;
    const src = localFilmSrc(video), gen = yieldGen;
    filmSharePending = true;
    let ok = false;
    try { ok = await r.startVideoElementShare(video, { auto: !!auto }); } catch { ok = false; } finally { filmSharePending = false; }
    if (!ok) {
      filmAutoFailSrc = src;
      toast(auto
        ? '🎬 点一下「🎬 直播本片给朋友」即可带声音把本片直播给朋友'
        : '⚠️ 这部影片暂时无法直播（可能是受保护的片源）。小屋不会改投你的桌面或游戏窗口');
      renderVoice();
      return false;
    }
    if (!canStreamCinema() || gen !== yieldGen) { r.stopScreenShare(); return false; }
    filmShare = { src };
    filmManualStopSrc = '';
    filmAutoFailSrc = '';
    const title = filmTitle();
    if (sync() && sync().broadcastLive) sync().broadcastLive(title);
    toast(auto
      ? `🎬 已自动把本地影片直播给朋友：《${title}》（点「⏹ 停止直播」可关闭）`
      : `🎬 正在直播本片给朋友（只有影片画面和声音）：《${title}》`);
    renderVoice();
    return true;
  }

  // Host side, every ~250 ms: auto-start the local film stream, follow film switches,
  // and stop cleanly when the film is closed (src cleared / the wall switched to a site).
  function tickFilmShare() {
    const r = rtc();
    const s = rtcState;
    if (!canStreamCinema()) {
      if (s && s.sharing && s.shareKind !== 'tv' && r) r.stopScreenShare();
      return;
    }
    const video = cinemaVideoEl();
    const src = localFilmSrc(video);
    if (filmShare && s && s.sharing) {
      if (!src) {
        filmShare = null;
        if (r) r.stopScreenShare();
        toast('本地影片已关闭，直播已停止');
      } else if (src !== filmShare.src) {
        filmShare.src = src;
        if (sync() && sync().broadcastLive) sync().broadcastLive(filmTitle());
      }
      return;
    }
    if (!r || !s || !s.supported || s.sharing || filmSharePending || !peers.size || !src || onlineSiteSynced()) return;
    if (src === filmManualStopSrc || src === filmAutoFailSrc) return;
    // A guest who opened the same film to follow along (SyncPlay) is watching, not showing.
    if (isGuest() && sync()?.remoteMode?.() === 'file' && !sync()?.isController?.()) return;
    if (!(video.readyState >= 2) || video.paused) return;
    startFilmShare(video, true);
  }

  // Someone else has the screen now: our own picture goes off the air without a word to the relay (it already
  // knows), and does not come back by itself. The page or film stays ours to share again.
  function yieldShare(name) {
    yieldGen++;
    tvManualStop = true;
    guestForcedLive = false;
    directReadySince = 0;
    const film = localFilmSrc(cinemaVideoEl());
    if (film) filmManualStopSrc = film;
    const live = !!(rtcState && rtcState.sharing), starting = tvPending || filmSharePending;
    if (tvShare || tvPending) stopTvShareSilent();
    else if (live) rtc()?.stopScreenShare();
    if (live || starting) toast(`📺 ${name} 开始放映，你的直播已让出银幕`);
    renderVoice();
  }

  // One line that says at a glance whether a picture is really travelling.
  function liveLine() {
    if (!isOnline()) return '';
    if (rtcState && rtcState.sharing) {
      const s = rtc()?.shareStats?.() || {};
      if (!peers.size) return '📡 直播已就绪 · 等朋友进门';
      if (!s.height) return '📡 正在推送 · 正在建立连接…';
      return `📡 正在推送 ${s.height}p · ${Math.round(s.fps)}fps · ${s.viewers} 位朋友`;
    }
    if (!sync()?.isLive?.()) return '';
    const by = sync()?.liveBy?.() || hostPeerId(), name = nameOf(by);
    return liveRemote ? `📡 正在接收来自 ${name} 的画面` : `⏳ ${name} 正在直播 · 等待画面…`;
  }
  function refreshLiveLine() {
    if (!ui?.liveLine) return;
    const text = liveLine();
    if (ui.liveLine.textContent !== text) ui.liveLine.textContent = text;
    ui.liveLine.hidden = !text;
  }

  async function toggleShare(forceScreen = false) {
    const r = rtc();
    if (!r || !canStreamCinema()) return;
    if (rtcState && rtcState.sharing) {
      // Remember a manual stop so the auto stream does not jump straight back on.
      if (rtcState.shareKind === 'tv') {
        stopTvShare(true);
        toast('已停止共享电视（点「📺 共享电视给朋友」可随时再开）');
        return;
      }
      if (filmShare) filmManualStopSrc = filmShare.src;
      r.stopScreenShare();
      return;
    }
    if (!peers.size) toast('房间里还没有朋友，先把邀请链接发出去吧');
    // Mac app with a TV page open: share the live TV itself (picking, playback, danmaku and sound).
    if (forceScreen !== true && tvAvailable()) {
      tvManualStop = false;
      tvFailAt = 0;
      // A click on 📺 while 满屏 would hand off to direct sync means "I want the live picture".
      if (isDirectCandidate()) { guestForcedLive = true; directReadySince = 0; render(); }
      await startTvShare(false);
      return;
    }
    // A local film always streams just the movie (canvas / element capture). Never falls through
    // to getDisplayMedia, which would capture the desktop or the game window itself.
    const video = forceScreen === true ? null : localFilm();
    if (video) {
      if (!(video.readyState >= 2)) { toast('影片还在加载，等画面出来后再点「🎬 直播本片给朋友」'); return; }
      filmManualStopSrc = '';
      filmAutoFailSrc = '';
      await startFilmShare(video, false);
      return;
    }
    if (forceScreen !== true && onlineSiteSynced()) { toast(SYNC_TIP); return; }
    // WKWebView has no Chrome tab picker and would self-capture the game window.
    if (isNativeApp()) { toast(NATIVE_TAB_TIP); return; }
    toast('请在弹窗里选「标签页」里的 Netflix / 爱奇艺等网页并勾选音频（不要选整个屏幕）');
    const ok = await r.startScreenShare();
    if (!ok) { toast('没有开始投屏（浏览器不支持或已取消）'); return; }
    if (!canStreamCinema()) { r.stopScreenShare(); return; }        // walked out while the picker was open
    const title = clean(shareTitle, 120) || (isHost() ? '房主的影院画面' : '朋友的影院画面');
    if (sync() && sync().broadcastLive) sync().broadcastLive(title);
    toast(`📡 正在 1080p 投送到朋友的影院/网络房：《${title}》`);
  }

  async function toggleMicUi() {
    const r = rtc();
    if (!r) return;
    const want = !(rtcState && rtcState.micOpen);
    const ok = await r.setMic(want);
    if (want && !ok) toast('无法打开麦克风（没有设备或没有授权）');
  }

  function isTypingTarget(target) {
    if (!target) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!target.isContentEditable;
  }

  function onKeyDown(event) {
    if (event.code !== 'KeyT' || event.repeat || pttKey || !isOnline()) return;
    if (event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) return;
    if (typeof desk !== 'undefined' && desk && desk.open) return;   // the desk keeps its keys
    if (!rtc() || !(rtcState && rtcState.supported)) return;
    pttKey = true;
    rtc().setPushToTalk(true);
  }

  function releasePttKey() {
    if (!pttKey) return;
    pttKey = false;
    if (rtc()) rtc().setPushToTalk(false);
  }

  function setNativeKeepAlive(active) {
    try {
      if (root.houseDesktop && root.houseDesktop.native && typeof root.houseDesktop.postMessage === 'function') {
        root.houseDesktop.postMessage({ action: 'keepAlive', active: !!active });
      }
    } catch {}
  }

  let keepAliveWorker = null, keepAliveUrl = '', lastKeepAlivePingAt = 0;
  function stopKeepAliveWorker() {
    if (keepAliveWorker) {
      try { keepAliveWorker.terminate(); } catch {}
      keepAliveWorker = null;
    }
    if (keepAliveUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try { URL.revokeObjectURL(keepAliveUrl); } catch {}
      keepAliveUrl = '';
    }
  }
  function keepAliveTick() {
    if (!isOnline()) return false;
    const now = Date.now();
    if (now - lastKeepAlivePingAt >= 8000) {
      lastKeepAlivePingAt = now;
      send({ type: 'ping', t0: now });
    }
    if (isHost()) tickCinema();
    return true;
  }
  function startKeepAliveWorker() {
    stopKeepAliveWorker();
    if (typeof Worker !== 'function' || typeof Blob !== 'function'
      || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
    try {
      const blob = new Blob(['setInterval(function(){postMessage(1);},5000);'], { type: 'application/javascript' });
      keepAliveUrl = URL.createObjectURL(blob);
      keepAliveWorker = new Worker(keepAliveUrl);
      keepAliveWorker.onmessage = () => keepAliveTick();
    } catch {
      stopKeepAliveWorker();
    }
  }

  // ------------------------------------------------------------ connection

  // `keep`: the connection dropped, or the page is going away. The place in the room is kept and taken back;
  // otherwise this is goodbye, and the relay is told so.
  function teardown(message, keep = false) {
    const wasOnline = isOnline();
    clearTimeout(resumeTimer);
    resumeTimer = 0;
    if (!keep) {
      if (wasOnline) send({ type: 'leave' });
      forgetSession();
    }
    root.houseAlerts?.dismiss?.('host-offline');
    awayPeers.clear();
    remoteScreens.clear();
    stopKeepAliveWorker();
    setNativeKeepAlive(false);
    lastKeepAlivePingAt = 0;
    const sock = ws;
    ws = null;
    photoCall('onSessionEnd');          // before rtc().reset(): cancel transfers, leave the host's albums
    if (sock) {
      // 1000 is a goodbye to the relay; anything else keeps the slot.
      try { sock.close(keep ? 4000 : 1000); } catch { /* already closed */ }
    }
    timers.forEach(t => { clearTimeout(t); clearInterval(t); });
    timers = [];
    status = 'offline';
    role = peerId = mySeat = null;
    roomId = inviteCode = hostName = '';
    expiresAt = 0;
    locked = false;
    seats = {};
    allowedRooms = BASE_ROOMS.slice();
    // Photo rooms are opt-in for every new room: never carried over to the next one.
    hostAllowed = hostAllowed.filter(room => !PHOTO_ROOMS.includes(room));
    peers.clear();
    knocks.clear();
    lastPresence = null;
    lastSentAt = lastRelayAt = 0;
    poseSeq.clear();
    tableHosts = {};
    relayHasTables = false;
    cinemaShared = true;
    rtt = null;
    rates = { chat: [], emote: [], piano: [], pet: [], chess: [] };
    chessApi()?.goOffline?.();
    stopMusicBroadcast();
    jukeboxQueue = [];
    songDraft = '';
    stereoApi()?.attachRemoteStream?.(null);
    stereoApi()?.setHostBoombox?.('');
    if (rtc()) rtc().reset();
    if (coop()) coop().reset();
    if (stereoApi() && stereoApi().applyRemoteState) stereoApi().applyRemoteState(null);
    lastStereoSig = '';
    if (liveRemote || (cinemaApi() && cinemaApi().isLiveStreaming && cinemaApi().isLiveStreaming())
      || (webRoomApi() && webRoomApi().isLiveStreaming && webRoomApi().isLiveStreaming())) {
      liveRemote = null;
      if (cinemaApi() && cinemaApi().closeLiveStream) cinemaApi().closeLiveStream();
      if (webRoomApi() && webRoomApi().closeLiveStream) webRoomApi().closeLiveStream();
    }
    sharedWebRoom = null;
    rtcState = null;
    lastCatSig = '';
    companionApi()?.applyRemoteState?.(null);
    wasSharing = false;
    filmShare = null;
    filmManualStopSrc = filmAutoFailSrc = '';
    filmSharePending = false;
    roomGen++;
    if ((tvPending || tvShare) && tvBridge() && tvBridge().stop) tvBridge().stop();
    tvShare = null;
    tvPending = false;
    tvManualStop = tvScreenOpen = false;
    tvFailAt = 0;
    guestForcedLive = false;
    directReadySince = 0;
    liveDismissed = false;
    pttKey = false;
    if (avatars()) avatars().clear();
    if (sync()) sync().reset();
    notice = message || '';
    if (message) toast(message);
    render();
    if (wasOnline) {
      tableContextChanged();
      emit('house:net-offline');
    }
  }

  function connect(url, hello) {
    if (typeof WebSocket !== 'function') return;
    teardown('');
    let sock;
    try {
      const parsed = new URL(url);
      if (!/^wss?:$/.test(parsed.protocol)) throw new Error('scheme');
      sock = new WebSocket(parsed.href);
      serverUrl = parsed.href;
    } catch {
      teardown('服务器地址无效（应以 ws:// 或 wss:// 开头）');
      return;
    }
    ws = sock;
    status = 'connecting';
    render();
    const timeout = setTimeout(() => {
      if (sock === ws && status === 'connecting') teardown('连接超时，请确认服务器已启动');
    }, 8000);
    timers.push(timeout);
    sock.onopen = () => {
      if (sock !== ws) return;
      clearTimeout(timeout);
      send(hello);
    };
    wire(sock);
  }

  function wire(sock) {
    sock.onmessage = event => {
      if (sock !== ws || typeof event.data !== 'string') return;
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg && msg.v === 1 && typeof msg.type === 'string') receive(msg);
    };
    sock.onclose = event => {
      if (sock !== ws) return;
      const code = event ? event.code : 1006;
      if (code === REPLACED) return teardown('这次联机已在另一个窗口继续');
      if (status === 'reconnecting') { ws = null; retryLater(); return; }
      // A normal close was meant, and 1008 is the relay showing us the door.
      if (status === 'online' && resumeInfo && code !== 1000 && code !== 1008) return beginReconnect();
      teardown(status === 'online' ? '连接已断开' : '无法连接或加入房间');
    };
  }

  // ------------------------------------------------------------ coming back after a dropped connection

  // The relay holds a lost player's place for five minutes. What it takes to claim it lives in sessionStorage:
  // this tab only, gone with it, and wiped by an explicit leave.
  const RESUME_KEY = 'mp.session', RESUME_MS = 5 * 60 * 1000, REPLACED = 4001;
  const RETRY_MS = [400, 1000, 2000, 4000, 8000, 10000];
  let resumeInfo = null, resumeTimer = 0, resumeTries = 0, rtcConfigKept = null, rtcHostKnown = true;

  function writeSession() {
    try { root.sessionStorage?.setItem(RESUME_KEY, JSON.stringify(resumeInfo)); } catch { /* this page load only */ }
  }
  function forgetSession() {
    resumeInfo = null;
    try { root.sessionStorage?.removeItem(RESUME_KEY); } catch { /* nothing was stored */ }
  }
  function rememberSession(msg) {
    if (typeof msg.reconnectToken !== 'string' || !msg.reconnectToken) { forgetSession(); return; }   // an older relay
    resumeInfo = { wsUrl: serverUrl, roomId, peerId, reconnectToken: msg.reconnectToken, role, name: myName, shirt: myShirt,
      expiresAt: Date.now() + RESUME_MS };
    writeSession();
  }
  // The five minutes count from the last moment we were surely connected.
  function touchSession() {
    if (!resumeInfo || !isOnline()) return;
    resumeInfo.expiresAt = Date.now() + RESUME_MS;
    writeSession();
  }
  function savedSession() {
    let info;
    try { info = JSON.parse(root.sessionStorage?.getItem(RESUME_KEY) || 'null'); } catch { return null; }
    const text = (v, pattern) => typeof v === 'string' && pattern.test(v);
    if (!info || !text(info.wsUrl, /^wss?:\/\//i) || !text(info.roomId, /^[a-f\d]{8,64}$/i) || !text(info.peerId, /^(?:host|guest)-[a-f\d]{8}$/)
      || !text(info.reconnectToken, /^[a-f\d]{32,128}$/i) || !(info.expiresAt > Date.now())) return null;
    return info;
  }

  function beginReconnect() {
    touchSession();
    const info = resumeInfo;
    teardown('', true);
    startReconnect(info, '连接中断，正在自动重连…');
  }
  function startReconnect(info, text) {
    resumeInfo = info;
    writeSession();
    myName = clean(info.name, 24);
    myShirt = String(info.shirt || '');
    status = 'reconnecting';
    notice = text;
    resumeTries = 0;
    toast(text);
    render();
    tryReconnect();
  }
  function tryReconnect() {
    resumeTimer = 0;
    const info = resumeInfo;
    if (status !== 'reconnecting' || !info) return;
    if (Date.now() >= info.expiresAt) { giveUp('重连超时，这次联机已结束'); return; }
    let sock;
    try { sock = new WebSocket(info.wsUrl); } catch { giveUp('无法重新连接'); return; }
    ws = sock;
    serverUrl = info.wsUrl;
    // A socket that neither opens nor answers is given up on, not waited for.
    timers.push(setTimeout(() => {
      if (sock !== ws || status !== 'reconnecting') return;
      ws = null;
      try { sock.close(4000); } catch { /* never opened */ }
      retryLater();
    }, 8000));
    sock.onopen = () => {
      if (sock === ws) send({ type: 'reconnect', roomId: info.roomId, peerId: info.peerId, reconnectToken: info.reconnectToken });
    };
    wire(sock);
  }
  function retryLater() {
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(tryReconnect, RETRY_MS[Math.min(resumeTries++, RETRY_MS.length - 1)]);
  }
  function giveUp(message) {
    teardown(message);
    if (invite && ui && !ui.knock) showKnockDialog();       // back to the invitation this page was opened with
  }
  // A page that was refreshed (or restored) within the five minutes walks straight back in.
  function resumeSaved() {
    if (status !== 'offline' || typeof WebSocket !== 'function') return false;
    const info = savedSession();
    if (!info || (invite && invite.roomId.toLowerCase() !== info.roomId.toLowerCase())) return false;
    startReconnect(info, '正在回到刚才的联机房间…');
    return true;
  }

  // A friend is out of the room but may be back any moment: everything treats them as gone, the list says why.
  function setAway(id) {
    const peer = peers.get(id);
    if (!peer) return null;
    peers.delete(id);
    poseSeq.delete(id);
    photoCall('onPeerLeft', id);
    if (rtc()) rtc().onPeerLeft(id);
    onRemoteStreamEnd(id);
    if (avatars()) avatars().removePeer(id);
    awayPeers.set(id, { name: peer.name, role: peer.role });
    return peer;
  }

  function startOnline(hello = {}) {
    status = 'online';
    notice = '';
    setNativeKeepAlive(true);
    startKeepAliveWorker();
    const ping = () => { lastKeepAlivePingAt = Date.now(); send({ type: 'ping', t0: lastKeepAlivePingAt }); };
    ping();
    [300, 600, 900].forEach(ms => timers.push(setTimeout(ping, ms)));
    timers.push(setInterval(() => { ping(); touchSession(); }, 10000));
    const probe = () => send({ type: 'ping', ts: clockMs() });
    probe();
    timers.push(setInterval(probe, PROBE_MS));
    // Not tied to the render loop, so the host heartbeat survives a hidden tab.
    timers.push(setInterval(tickCinema, 250));
    if (lastState && SEATS.includes(lastState.seatId)) claimSeat(lastState.seatId);
    relayHasTables = !!hello.tableHosts;
    tableHosts = { ...hello.tableHosts };
    cinemaShared = hello.cinemaSharedControl !== false;
    if (myGame) enterTable(myGame);
    render();
    tableContextChanged();
    emit('house:net-welcome');
  }

  function cleanRooms(list) {
    const p = protocol();
    const known = (p && p.OPTIONAL_ROOMS) || BASE_ROOMS.concat(EXTRA_ROOMS);
    const never = (p && p.NEVER_SHARED) || [];
    const raw = Array.isArray(list) ? list : [];
    return known.filter(room => !never.includes(room) && (BASE_ROOMS.includes(room) || raw.includes(room)));
  }

  function addPeer(peer, rooms) {
    if (!peer || typeof peer.peerId !== 'string' || peer.peerId === peerId) return;
    peers.set(peer.peerId, {
      name: clean(peer.name, 24) || '朋友', shirt: peer.shirt, role: peer.role === 'host' ? 'host' : 'guest',
      allowedRooms: rooms === undefined ? [] : cleanRooms(rooms),
    });
    if (avatars()) avatars().upsertPeer(peer);
  }

  function applySeats(map) {
    seats = map && typeof map === 'object' ? { ...map } : {};
    if (avatars()) avatars().applySeats(seats);
    if (mySeat && seats[mySeat] && seats[mySeat] !== peerId) loseSeat(nameOf(seats[mySeat]));
  }

  // Who was already on a mic, a walkie-talkie or the hall's music when we walked in.
  function tellRtc(list) {
    for (const p of Array.isArray(list) ? list : []) {
      if (p && peers.has(p.peerId) && (p.mic || p.radio || p.musicSharing)) {
        rtc()?.onPeerRtcState(p.peerId, { mic: !!p.mic, speaking: false, sharing: !!p.sharing, radio: !!p.radio,
          musicSharing: !!p.musicSharing, musicStreamId: String(p.musicStreamId || ''),
          musicTrackId: String(p.musicTrackId || ''), boombox: p.boombox === true });
      }
    }
  }

  // The relay kept our cinema seat, but after a page refresh nobody here is sitting in it.
  function settleSeat(resumed) {
    if (resumed && !mySeat && Object.values(seats).includes(peerId)) releaseSeat();
  }

  const receivers = {
    room_created(msg) {
      role = 'host';
      ({ roomId, inviteCode, peerId } = msg);
      expiresAt = msg.expiresAt;
      allowedRooms = Array.isArray(msg.allowedRooms) ? cleanRooms(msg.allowedRooms) : BASE_ROOMS.slice();
      hostAllowed = allowedRooms.slice();
      locked = !!msg.locked;
      jukeboxQueue = cleanQueue(msg.jukeboxQueue);
      peers.clear();
      if (avatars()) avatars().clear();
      const back = Array.isArray(msg.peers) ? msg.peers : [];       // friends already here when we come back
      for (const p of back) addPeer(p, p && p.allowedRooms);
      rememberSession(msg);
      startOnline(msg);
      startRtc(msg.rtcConfig);
      tellRtc(back);
      applySeats(msg.seats);
      settleSeat(msg.resumed);
      if (sync() && msg.cinema) sync().onSync(msg.cinema, { isHost: true });
      chessApi()?.applyRemote?.(msg.chess ?? null);          // null: the study is closed, the table stays our own
      if (stereoApi() && stereoApi().broadcastStereo) stereoApi().broadcastStereo();
      // Gifts Santa left before the room was opened are everyone's too.
      const gifts = root.houseChristmas?.santaGifts?.() || [];
      if (gifts.length && !msg.resumed) sendXmasHat({ type: 'santa', gifts });
      photoCall('onHostSessionStart', allowedRooms.slice());
      for (const id of peers.keys()) photoCall('onPeerJoined', id, peerAllowedRooms(id));
      if (msg.resumed) toast('✅ 已重新连接，房间还在');
      else openPanel(true);
    },
    reconnect_failed() {
      giveUp('房间已经关闭，没能重新连上');
    },
    host_offline(msg) {
      if (!isGuest()) return;
      setAway(msg.peerId);
      const text = '房主暂时掉线，等待重连中…';
      if (!immersed()) toast(text);
      root.houseAlerts?.push?.({ id: 'host-offline', text, urgent: true });
      render();
      tableContextChanged();
    },
    host_reconnected(msg) {
      if (!isGuest() || !msg.peer) return;
      awayPeers.delete(msg.peerId);
      addPeer(msg.peer);
      if (rtc()) {
        // Voice was set up while nobody knew who the host was (both of us dropped): once more, properly.
        if (!rtcHostKnown) startRtc(rtcConfigKept); else rtc().onPeerJoined(msg.peerId);
      }
      root.houseAlerts?.dismiss?.('host-offline');
      photoCall('onSessionEnd');
      photoCall('onGuestSessionStart', msg.peerId, allowedRooms.slice());
      lastPresence = null;
      if (avatars()) avatars().applySeats(seats);
      toast('✅ 房主回来了');
      render();
      tableContextChanged();
    },
    peer_disconnected(msg) {
      const peer = setAway(msg.peerId);
      if (!peer) return;
      if (!immersed()) toast(`${peer.name} 暂时掉线，5 分钟内会自动回来`);
      render();
      tableContextChanged();
    },
    knocking() {
      status = 'knocking';
      render();
    },
    welcome(msg) {
      role = 'guest';
      peerId = msg.peerId;
      roomId = msg.roomId;
      hostName = clean(msg.hostName, 24);
      allowedRooms = Array.isArray(msg.allowedRooms) ? cleanRooms(msg.allowedRooms) : BASE_ROOMS.slice();
      peers.clear();
      if (avatars()) avatars().clear();
      if (sync()) sync().reset();
      (Array.isArray(msg.peers) ? msg.peers : []).forEach(p => addPeer(p));    // not the index as its rooms
      jukeboxQueue = cleanQueue(msg.jukeboxQueue);
      rememberSession(msg);
      startOnline(msg);
      startRtc(msg.rtcConfig);
      tellRtc(msg.peers);
      applySeats(msg.seats);
      settleSeat(msg.resumed);
      // The plaza is the host's: the same boxes, opened ones gone; any gifts of one's own are put away.
      root.houseChristmas?.applyRemoteHatEvent?.({ type: 'santa', gifts: msg.xmasSanta?.gifts || [], opened: msg.xmasSanta?.opened || [], late: true });
      if (sync() && msg.cinema) sync().onSync(msg.cinema, { isHost: false });
      if (msg.webroom && msg.webroom.url) { sharedWebRoom = msg.webroom; render(); }
      chessApi()?.applyRemote?.(msg.chess ?? null);
      if (msg.stereo && stereoApi() && stereoApi().applyRemoteState) {
        const now = Number.isFinite(msg.serverTime) ? msg.serverTime
          : (sync() && sync().serverNow ? sync().serverNow() : Date.now());
        stereoApi().applyRemoteState(msg.stereo, now);
      }
      photoCall('onGuestSessionStart', hostPeerId(), allowedRooms.slice());
      closeKnockDialog();
      if (msg.hostOffline) root.houseAlerts?.push?.({ id: 'host-offline', text: '房主暂时掉线，等待重连中…', urgent: true });
      toast(msg.resumed ? '✅ 已重新连接，不用再敲门' : '欢迎进门！');
    },
    denied(msg) {
      teardown(DENY_REASONS[msg.reason] || '没有进入房间');
    },
    error(msg) {
      const code = msg.error || msg.reason;
      const text = DENY_REASONS[code] || `服务器提示：${clean(code, 80) || '请求失败'}`;
      if (isOnline()) toast(text);
      else teardown(text);
    },
    knock_request(msg) {
      if (!isHost() || typeof msg.knockId !== 'string') return;
      const name = clean(msg.name, 24) || '朋友';
      knocks.set(msg.knockId, { name, shirt: msg.shirt });
      if (!immersed()) toast(`🚪 ${name} 在敲门`);
      notify({ type: 'knock', name });
      render();
    },
    peer_joined(msg) {
      if (msg.peer) awayPeers.delete(msg.peer.peerId);
      addPeer(msg.peer, isHost() ? msg.allowedRooms : undefined);
      if (msg.peer && rtc() && typeof msg.peer.peerId === 'string') rtc().onPeerJoined(msg.peer.peerId);
      if (isHost() && msg.peer && peers.has(msg.peer.peerId)) {
        photoCall('onPeerJoined', msg.peer.peerId, peerAllowedRooms(msg.peer.peerId));
      }
      if (msg.peer) {
        const name = clean(msg.peer.name, 24) || '朋友';
        if (!immersed()) toast(msg.resumed ? `${name} 回来了` : `${name} 进来了`);
        notify({ type: 'join', name });
      }
      lastPresence = null;            // show ourselves to the newcomer quickly
      lastCatSig = '';                // and Tuanzi
      if (avatars()) avatars().applySeats(seats);
      render();
      tableContextChanged();
    },
    peer_left(msg) {
      if (awayPeers.has(msg.peerId)) {                   // `offline`: only dropped, peer_disconnected said so already
        if (!msg.offline) { awayPeers.delete(msg.peerId); render(); }
        return;
      }
      if (!peers.has(msg.peerId)) return;
      if (!immersed()) toast(`${nameOf(msg.peerId)} 离开了`);
      notify({ type: 'leave', name: nameOf(msg.peerId) });
      peers.delete(msg.peerId);
      poseSeq.delete(msg.peerId);
      photoCall('onPeerLeft', msg.peerId);
      if (rtc()) rtc().onPeerLeft(msg.peerId);
      onRemoteStreamEnd(msg.peerId);
      if (avatars()) avatars().removePeer(msg.peerId);
      render();
      tableContextChanged();
    },
    table_host(msg) {
      if (typeof msg.game !== 'string') return;
      if (msg.hostId) tableHosts[msg.game] = msg.hostId;
      else delete tableHosts[msg.game];
      tableContextChanged();
    },
    cinema_control(msg) {
      cinemaShared = msg.allowGuests !== false;
      if (ui) ui.renderKey = '';
      render();
    },
    table_msg(msg) {
      if (!isOnline() || !peers.has(msg.from)) return;
      notifyTable(tableListeners, msg);
    },
    peer_presence(msg) {
      applyPose(msg, true);
    },
    seat_update(msg) {
      applySeats(msg.seats);
    },
    seat_denied(msg) {
      if (msg.ownerPeerId) seats[msg.seatId] = msg.ownerPeerId;
      if (mySeat === msg.seatId) loseSeat(clean(msg.ownerName, 24) || '其他人');
    },
    chat(msg) {
      const text = clean(msg.text, 140);
      if (!text) return;
      if (avatars()) avatars().showChat(msg.peerId, text);
      addLog(clean(msg.name, 24) || '朋友', text);
      if (msg.peerId !== peerId) notify({ type: 'chat', name: clean(msg.name, 24) || '朋友', text });
    },
    emote(msg) {
      if (msg.kind === 'tvdirect') { onTvDirectRequest(msg); return; }
      if (msg.kind === 'tvlive') { onTvLiveRequest(msg); return; }   // a request, not a floating emote
      const icon = EMOTES[msg.kind];
      if (!icon) return;
      if (avatars()) avatars().showEmote(msg.peerId, icon);
      addLog(clean(msg.name, 24) || '朋友', icon);
      if (msg.peerId !== peerId) notify({ type: 'emote', name: clean(msg.name, 24) || '朋友', icon });
      if (coop()) {
        const mine = msg.peerId === peerId;
        const room = mine ? (lastState ? String(lastState.room ?? '') : '')
          : (avatars() && avatars().peerRoom ? avatars().peerRoom(msg.peerId) : '');
        const seatId = mine ? mySeat : null;
        coop().onEmote({ peerId: msg.peerId, name: clean(msg.name, 24), kind: msg.kind, icon, room, seatId });
      }
    },
    rtc_offer(msg) {
      if (rtc() && peers.has(msg.from)) rtc().onOffer(msg.from, msg.sdp);
    },
    rtc_answer(msg) {
      if (rtc() && peers.has(msg.from)) rtc().onAnswer(msg.from, msg.sdp);
    },
    rtc_ice(msg) {
      if (rtc() && peers.has(msg.from)) rtc().onIce(msg.from, msg.cands);
    },
    peer_rtc_state(msg) {
      if (!peers.has(msg.peerId)) return;
      const state = { mic: !!msg.mic, speaking: !!msg.speaking, sharing: !!msg.sharing, radio: !!msg.radio,
        musicSharing: !!msg.musicSharing, musicStreamId: String(msg.musicStreamId || ''),
        musicTrackId: String(msg.musicTrackId || ''), boombox: msg.boombox === true };
      if (rtc()) rtc().onPeerRtcState(msg.peerId, state);
      else if (avatars() && avatars().setPeerRtc) avatars().setPeerRtc(msg.peerId, state);
    },
    xmas_hat(msg) {
      if (msg.peerId === peerId || !peers.has(msg.peerId)) return;
      root.houseChristmas?.applyRemoteHatEvent?.({ ...msg, type: msg.kind, fromName: clean(msg.name, 24) });
    },
    cat_state(msg) {
      if (!isGuest()) return;
      companionApi()?.applyRemoteState?.({ room: msg.room, x: msg.x, z: msg.z, y: msg.y, face: msg.face, petting: msg.petting });
    },
    piano_note(msg) {
      if (msg.peerId === peerId || !peers.has(msg.peerId) || !coop()) return;
      coop().onPianoNote({ peerId: msg.peerId, name: clean(msg.name, 24), shirt: msg.shirt, key: msg.key, vel: msg.vel });
    },
    pet_cat(msg) {
      if (msg.peerId === peerId || !peers.has(msg.peerId) || !coop()) return;
      coop().onPetCat({ peerId: msg.peerId, name: clean(msg.name, 24), room: clean(msg.room, 24) });
    },
    chess_state(msg) {
      if (isOnline() && msg.chess && allowedRooms.includes(CHESS_ROOM)) chessApi()?.applyRemote?.(msg.chess);
    },
    rooms_updated(msg) {
      if (!isOnline() || !Array.isArray(msg.allowedRooms)) return;
      allowedRooms = cleanRooms(msg.allowedRooms);
      if (!allowedRooms.includes(CHESS_ROOM)) chessApi()?.goOffline?.();
      if (isHost()) {
        hostAllowed = allowedRooms.slice();
        const perPeer = msg.peerRooms && typeof msg.peerRooms === 'object' ? msg.peerRooms : null;
        for (const [id, peer] of peers) {
          if (peer.role !== 'guest') continue;
          if (perPeer && Array.isArray(perPeer[id])) peer.allowedRooms = cleanRooms(perPeer[id]);
          else peer.allowedRooms = peer.allowedRooms.filter(r => allowedRooms.includes(r));
        }
      }
      photoCall('onPermissionsChanged', allowedRooms.slice(), { role, peers: peerSummary() });
      if (isGuest()) leaveClosedRoom();
      if (ui) ui.renderKey = '';
      render();
    },
    room_locked(msg) {
      locked = !!msg.locked;
      if (locked) knocks.clear();
      render();
    },
    cinema_sync(msg) {
      if (sync()?.onSync(msg.cinema, { isHost: isHost() }) === true) yieldShare(nameOf(msg.cinema.controllerId));
      refreshLiveLine();
    },
    webroom_sync(msg) {
      if (isHost() || !msg || !msg.webroom || !msg.webroom.url) return;
      sharedWebRoom = msg.webroom;
      render();
      toast('🌐 房主在网络房分享了页面，点联机面板可同步打开');
    },
    stereo_queue(msg) {
      if (!isOnline()) return;
      jukeboxQueue = cleanQueue(msg.queue);
      const latest = cleanSong(msg.latest);
      if (latest && isHost() && latest.fromPeerId !== peerId) {
        const text = `🎵 ${latest.fromName} 点歌：《${clean(songName(latest), 40)}》`;
        root.houseAlerts?.push({ kind: 'jukebox', id: 'jukebox:' + latest.id, text, ttl: 4500 });
        if (!immersed()) toast(text);
      }
      jukeboxChanged();
    },
    stereo_sync(msg) {
      if (isHost() || !msg) return;
      if (stereoApi() && stereoApi().applyRemoteState) {
        if (!msg.stereo) { lastStereoSig = ''; stereoApi().applyRemoteState(null); return; }
        const now = sync() && sync().serverNow ? sync().serverNow() : Date.now();
        stereoApi().applyRemoteState(msg.stereo, now);
        const s = msg.stereo;
        const sig = s.source === 'none' ? '' : `${s.source}|${s.title}|${s.url}`;
        if (s.playing && sig && sig !== lastStereoSig) {
          lastStereoSig = sig;
          toast(`🎵 房主正在放歌：${clean(s.title, 40) || '音乐'}，${stereoApi()?.jukeboxState?.()?.listening ? '大厅里可以直接听到' : '点大厅音响可同步收听'}`);
        } else if (!sig) {
          lastStereoSig = '';
        }
      }
    },
    pong(msg) {
      if (msg.ts !== undefined) {
        const sample = clockMs() - msg.ts;
        if (Number.isFinite(sample) && sample >= 0) rtt = rtt === null ? sample : rtt * 0.7 + sample * 0.3;
        renderPing();
        return;
      }
      if (sync()) sync().recordPong(msg.t0, msg.serverTime);
      // An open game learned the clock before this sample: tell it if the answer really moved.
      if (isOnline() && Math.abs(clockOffset() - tableOffset) > 100) tableContextChanged();
    },
    kicked() {
      teardown('房主请你离开了房间');
    },
    room_closed() {
      teardown('房主离开了，房间已关闭');
    },
  };

  // Guest side: the host just closed the room we stand in (maybe inside an album or a photo).
  function leaveClosedRoom(tries = 0) {
    if (!isGuest()) return;
    const here = typeof currentRoomName === 'function' ? currentRoomName()
      : (lastState ? String(lastState.room ?? '') : '');
    if (!here || allowedRooms.includes(here)) return;
    if (!tries) {
      toast('房主已关闭该区域，带你回到大厅');
      try {
        if (typeof shown === 'number' && shown >= 0 && typeof hide === 'function') hide();
        const d = typeof document !== 'undefined' ? document.getElementById('desk') : null;
        if (d && d.open && d.dataset.mode === 'timeline') d.close();
      } catch { /* the viewer is not essential */ }
    }
    if (typeof travel !== 'function') return;
    if (typeof houseWarm !== 'undefined') houseWarm.flush('relocate');
    // Another room/album switch is running: try again when it is done.
    if (typeof switching !== 'undefined' && switching) {
      if (tries < 50) timers.push(setTimeout(() => leaveClosedRoom(tries + 1), 120));
      else root.__mpRelocate = true;
      return;
    }
    travel('大厅');
  }

  function receive(msg) {
    if (Object.prototype.hasOwnProperty.call(receivers, msg.type)) receivers[msg.type](msg);
  }

  // ------------------------------------------------------------ UI

  function el(tag, props, children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key in node) node[key] = value;
      else node.setAttribute(key, value);
    }
    for (const child of children || []) if (child) node.appendChild(child);
    return node;
  }

  // A folded section: a line to press, and what it hides.
  const fold = (text, children, open) => el('details', { className: 'mp-fold', open: !!open }, [el('summary', { text }), ...children]);

  const button = (text, onClick, className) => el('button', {
    type: 'button', text, className: className || '',
    onclick: event => { if (event.detail) event.currentTarget.blur(); onClick(); },
  });

  // Typing in our fields must not walk the kid or open the game menu.
  function guardKeys(node) {
    node.addEventListener('keydown', event => {
      const tag = event.target.tagName;
      const toggles = tag === 'INPUT' && /^(checkbox|radio|range|color)$/.test(event.target.type || '');
      if (event.code === 'Escape') {
        event.target.blur();
        if (node === ui.chatBar && ui.chatBar.classList.contains('mp-docked')) closePanel();
        else if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          if (node === ui.panel) closePanel();
          if (node === ui.knock) cancelKnockDialog();
        }
        event.preventDefault();
        event.stopPropagation();
      } else if (event.code === 'KeyO' && toggles && node !== ui.knock) {
        event.target.blur();
        closePanel();
        event.stopPropagation();
      } else if (tag === 'INPUT' || ((tag === 'BUTTON' || tag === 'SUMMARY') && (event.code === 'Enter' || event.code === 'Space'))) {
        if (event.code === 'Enter' && (event.isComposing || event.keyCode === 229)) event.preventDefault();
        event.stopPropagation();
      }
    });
  }

  const load = (key, fallback) => {
    try { return root.localStorage.getItem(`mp.${key}`) || fallback; } catch { return fallback; }
  };
  const store = (key, value) => {
    try { root.localStorage.setItem(`mp.${key}`, value); } catch { /* private mode */ }
  };

  const isNativeApp = () => !!(root.houseDesktop && root.houseDesktop.native);
  const servedByHttp = () => !isNativeApp() && typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
  function normalizeServerUrl(raw) {
    const text = String(raw || '').trim();
    if (!text) return DEFAULT_SERVER;
    const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(text)
      ? text
      : (/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(text) ? 'ws://' + text : 'wss://' + text);
    try {
      const u = new URL(withScheme);
      if (u.protocol === 'https:') u.protocol = 'wss:';
      else if (u.protocol === 'http:') u.protocol = 'ws:';
      if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return text;
      if (!u.pathname || u.pathname === '/' || /\/arcade\/?$/i.test(u.pathname)) u.pathname = '/ws';
      u.search = u.hash = '';
      return u.href;
    } catch {
      return text;
    }
  }
  const defaultServer = () => servedByHttp()
    ? `${location.protocol === 'https:' ? 'wss://' : 'ws://'}${location.host}/ws`
    : load('server', DEFAULT_SERVER);

  function inviteLink() {
    let base;
    if (servedByHttp()) base = new URL(location.origin + location.pathname);
    else {
      base = new URL(serverUrl);
      base.protocol = base.protocol === 'wss:' ? 'https:' : 'http:';
      base.pathname = base.pathname.replace(/ws\/?$/, 'arcade/');
      base.search = base.hash = '';
    }
    base.searchParams.set('room', roomId);
    base.searchParams.set('invite', inviteCode);
    return base.href;
  }

  const SHIRTS = ['#e52521', '#e86a33', '#f2b632', '#2e9e6b', '#2f8fd8', '#c65a8a', '#f4efe4'];

  function identityFields(fallbackName) {
    const name = el('input', { type: 'text', maxLength: 24, value: load('name', fallbackName), autocomplete: 'off' });
    const shirt = el('input', { type: 'color', value: load('shirt', '#e52521'), title: '自定义颜色' });
    const swatches = SHIRTS.map(color => {
      const b = button('', () => { shirt.value = color; mark(); }, 'mp-swatch');
      b.setAttribute('aria-label', '衣服颜色 ' + color);
      b.setAttribute('style', 'background:' + color);
      return b;
    });
    const mark = () => swatches.forEach((b, i) => b.setAttribute('aria-pressed', String(SHIRTS[i] === shirt.value)));
    shirt.addEventListener('input', mark);
    mark();
    const server = servedByHttp() ? null
      : el('input', {
          type: 'text', value: defaultServer(), spellcheck: false, autocomplete: 'off',
          placeholder: '填写你的域名（如 example.com）或 ws://127.0.0.1:8790/ws',
        });
    const who = [
      el('label', { text: '昵称' }, [name]),
      el('div', { className: 'mp-field' }, [el('span', { text: '衣服颜色' }), el('div', { className: 'mp-swatches' }, [shirt, ...swatches])]),
    ];
    const where = server && el('label', { text: '联机服务器（填域名即可，自动记住）' }, [server]);
    const nodes = [...who, where];
    const read = () => {
      const value = {
        name: clean(name.value, 24) || fallbackName,
        shirt: shirt.value,
        url: server ? normalizeServerUrl(server.value) : defaultServer(),
      };
      store('name', value.name);
      store('shirt', value.shirt);
      if (server) { server.value = value.url; store('server', value.url); }
      return value;
    };
    return { nodes, who, where, read };
  }

  function parseInviteInput(raw) {
    try {
      const u = new URL(String(raw || '').trim());
      if (!/^https?:$/.test(u.protocol)) return null;
      const room = u.searchParams.get('room');
      const code = u.searchParams.get('invite');
      const valid = v => /^[a-f0-9]{8,64}$/i.test(v || '');
      if (!valid(room) || !valid(code)) return null;
      const wsUrl = `${u.protocol === 'https:' ? 'wss://' : 'ws://'}${u.host}/ws`;
      return { roomId: room, inviteCode: code, wsUrl };
    } catch {
      return null;
    }
  }

  // Offline: who you are, open a room, or knock at a friend's. Everything else is folded away.
  function createView() {
    const fields = identityFields('小房主');
    const passInput = el('input', {
      type: 'password', maxLength: 128, value: load('passcode', ''),
      placeholder: '服务器未设暗号可留空', autocomplete: 'off',
    });
    const boxes = EXTRA_ROOMS.map(room => el('input', { type: 'checkbox', value: room, checked: hostAllowed.includes(room) }));
    const joinInput = el('input', {
      type: 'text', placeholder: '粘贴朋友发来的邀请链接', 'aria-label': '邀请链接',
      spellcheck: false, autocomplete: 'off',
    });
    const create = button('创建联机房间', () => {
      const me = fields.read();
      const passcode = String(passInput.value || '').trim();
      store('passcode', passcode);
      myName = me.name;
      myShirt = me.shirt;
      hostAllowed = BASE_ROOMS.concat(boxes.filter(b => b.checked).map(b => b.value));
      const payload = { type: 'create_room', name: me.name, shirt: me.shirt, allowedRooms: hostAllowed };
      if (passcode) payload.passcode = passcode;
      connect(me.url, payload);
    }, 'mp-primary mp-cta');
    const knock = button('敲门进入', () => {
      const parsed = parseInviteInput(joinInput.value);
      if (!parsed) { toast('邀请链接格式不对，请完整复制'); return; }
      const me = fields.read();
      myName = me.name;
      myShirt = me.shirt;
      connect(parsed.wsUrl, {
        type: 'knock', roomId: parsed.roomId, inviteCode: parsed.inviteCode, name: me.name, shirt: me.shirt,
      });
    });
    joinInput.addEventListener('keydown', event => {
      if ((event.code === 'Enter' || event.code === 'NumpadEnter') && !event.isComposing && event.keyCode !== 229) knock.click();
    });
    return [
      el('div', { className: 'mp-card' }, [
        el('div', { className: 'mp-identity' }, fields.who),
        create,
        el('div', { className: 'mp-or', text: '或者去朋友家' }),
        el('div', { className: 'mp-join' }, [joinInput, knock]),
      ]),
      fold('⚙️ 开放房间权限', [roomGrid(boxes, '朋友可以去哪里（大厅、影院固定开放）')]),
      // Opened by itself after a failed try: the reason is usually in here.
      fold(fields.where ? '🔑 建房暗号与服务器' : '🔑 建房暗号', [
        el('label', { className: 'mp-field' }, [el('span', { text: '建房暗号（仅当房主需要）' }), passInput]),
        fields.where,
      ], !!notice),
    ];
  }

  // Which rooms friends may walk into, as pills. The two private rooms are shown, and cannot be opened.
  function roomGrid(boxes, legend, note) {
    return el('fieldset', { className: 'mp-rooms' }, [
      el('legend', { text: legend }),
      el('div', { className: 'mp-pills' }, [
        ...boxes.map(box => el('label', { className: 'mp-check' }, [box, el('span', { text: box.value })])),
        ...(protocol()?.NEVER_SHARED || []).map(room => el('span', { className: 'mp-private', text: `${room} 🔒 始终私密` })),
      ]),
      note && el('p', { className: 'mp-muted', text: note }),
    ]);
  }

  const peerShirtOf = (id, peer) => avatars()?.peerShirt?.(id) || peer.shirt || '#c9a24a';

  // Room and speaking badges change far more often than the list does: update them in place.
  function refreshCards() {
    if (!ui || !ui.cards) return;
    const voice = new Map(((rtcState && rtcState.remotePeers) || []).map(p => [p.peerId, p]));
    for (const [id, card] of ui.cards) {
      const v = voice.get(id), room = avatars()?.peerRoom?.(id) || '';
      const badge = v ? [v.sharing && '📡 投屏', v.radio && '📻 对讲机', v.speaking && '说话中', v.mic && !v.speaking && '🎙️'].filter(Boolean).join(' · ') : '';
      if (card.room.textContent !== room) card.room.textContent = room;
      card.room.hidden = !room;
      if (card.badge.textContent !== badge) card.badge.textContent = badge;
    }
  }

  function peerList() {
    ui.cards = new Map();
    if (!peers.size && !awayPeers.size) return el('p', { className: 'mp-muted', text: '还没有朋友在房间里' });
    const voice = new Map(((rtcState && rtcState.remotePeers) || []).map(p => [p.peerId, p]));
    const away = [...awayPeers].map(([id, peer]) => el('li', { className: 'mp-away' }, [
      el('i', { className: 'mp-dot' }),
      el('div', { className: 'mp-who' }, [el('b', { text: (peer.role === 'host' ? '👑 ' : '') + peer.name }), el('em', { text: '掉线 · 等待重连' })]),
      isHost() && button('请出', () => send({ type: 'kick', peerId: id }), 'mp-danger'),
    ]));
    return el('ul', { className: 'mp-friends' }, [...peers].map(([id, peer]) => {
      const v = voice.get(id);
      const mute = v && v.mic && button(v.muted ? '🔇 已静音' : '🔈 静音', () => {
        if (rtc()) rtc().setPeerMuted(id, !v.muted);
      });
      if (mute) mute.setAttribute('aria-label', `${v.muted ? '取消静音' : '静音'} ${peer.name}`);
      const volume = v && v.mic && el('input', { type: 'range', className: 'mp-volume', min: '0', max: '1', step: '0.05',
        value: String(v.volume ?? 1), 'aria-label': `${peer.name} 的音量` });
      if (volume) {
        volume.addEventListener('input', () => rtc()?.setPeerVolume?.(id, Number(volume.value)));
        volume.addEventListener('change', () => volume.blur?.());
      }
      const dot = el('i', { className: 'mp-dot' });
      dot.setAttribute('style', 'background:' + peerShirtOf(id, peer));
      const card = { room: el('em', { className: 'mp-room' }), badge: el('small') };
      ui.cards.set(id, card);
      return el('li', {}, [
        dot,
        el('div', { className: 'mp-who' }, [el('b', { text: (peer.role === 'host' ? '👑 ' : '') + peer.name }), card.room, card.badge]),
        mute,
        volume,
        isHost() && button('请出', () => send({ type: 'kick', peerId: id }), 'mp-danger'),
      ]);
    }).concat(away));
  }

  // Positions for the town map: where each friend is, in their own room's coordinates.
  function mapFriends() {
    if (!isOnline()) return [];
    const a = avatars();
    const voice = new Map(((rtcState && rtcState.remotePeers) || []).map(p => [p.peerId, p]));
    return [...peers].map(([id, peer]) => {
      const at = a?.voicePose?.(id);
      return at && { id, name: peer.name, shirt: peerShirtOf(id, peer), room: at.room, sub: at.sub, x: at.x, y: at.y, z: at.z,
        speaking: !!voice.get(id)?.speaking };
    }).filter(Boolean);
  }

  // Voice settings in the panel: relay-only (only when the server offers TURN).
  function voiceSettings() {
    if (!rtcState || !rtcState.supported) {
      return el('p', { className: 'mp-muted', text: '这个浏览器不支持语音通话' });
    }
    const nodes = [
      el('p', { className: 'mp-muted', text: '麦克风默认关闭。点 🎙️ 开麦，或按住 T / 🗣️ 说话。' })];
    if (rtcState.hasTurn) {
      const box = el('input', { type: 'checkbox', checked: !!rtcState.relayOnly,
        onchange: () => { if (rtc()) rtc().setRelayOnly(box.checked); } });
      nodes.push(el('label', { className: 'mp-check' }, [box, el('span', { text: '只走中转服务器（隐藏我的网络地址）' })]));
    }
    return el('div', { className: 'mp-voice-settings' }, nodes);
  }

  // ---- online: a strip, the voice bar, and three tabs. The strip, the bar and the tabs are made once;
  // only the pages below them are rebuilt, so a pressed microphone never loses its button.
  const TABS = [['friends', '👥 好友'], ['share', '📺 共享'], ['settings', '⚙️ 设置']];
  let onTab = 'friends';
  function pickTab(id, focus) {
    onTab = id;
    TABS.forEach(([name], i) => {
      const tab = ui.tabs[i], here = name === id;
      tab.setAttribute('aria-selected', String(here));
      tab.setAttribute('tabindex', here ? '0' : '-1');
      if (here && focus) tab.focus();
      if (ui.pages[name]) ui.pages[name].hidden = !here;
    });
    placeChat();
  }
  const page = (id, children) => (ui.pages[id] = el('div', { id: 'mpPage-' + id, className: 'mp-pane', role: 'tabpanel',
    'aria-label': TABS.find(t => t[0] === id)[1], hidden: id !== onTab }, children));

  // One press: the link is on the clipboard. Where that is refused, the link itself is shown, selected.
  function copyInvite() {
    const manual = () => { pickTab('settings'); ui.link?.select?.(); toast('请按 Ctrl/⌘+C 复制'); };
    const clip = root.navigator && root.navigator.clipboard;
    if (clip) clip.writeText(inviteLink()).then(() => toast('链接已复制'), manual);
    else manual();
  }

  function renderStrip() {
    ui.strip.hidden = ui.deck.hidden = ui.tabRow.hidden = !isOnline();
    ui.status.hidden = isOnline();                       // the strip says it
    if (!isOnline()) { ui.strip.replaceChildren(); return; }
    const host = isHost(), n = peers.size + 1;
    const code = el('span', { className: 'mp-code', text: host ? `${locked ? '🔒' : '👑'} ${roomId.slice(0, 6).toUpperCase()}` : `🏠 ${hostName || '朋友'}的家`,
      title: host ? (locked ? '房间已锁门' : '你的房间') : '你在这里做客' });
    ui.strip.replaceChildren(...[
      code,
      el('span', { className: 'mp-count', text: `${n} 人在线` }),
      host && button('📋 复制邀请', copyInvite, 'mp-primary'),
      button('退出', () => teardown(host ? '房间已关闭' : '你已离开房间'), 'mp-danger'),
    ].filter(Boolean));
    ui.tabs[0].textContent = knocks.size ? `👥 好友 (${knocks.size})` : TABS[0][1];
    ui.tabs[0].classList.toggle('mp-alert', knocks.size > 0);
  }

  function friendsPage() {
    ui.photoSlot = el('div', { className: 'mp-slot' });
    return page('friends', [
      isHost() && knocks.size > 0 && el('section', { className: 'mp-knocks' }, [...knocks].map(([id, knock]) => el('div', {}, [
        el('span', { text: `🔔 ${knock.name} 正在敲门` }),
        button('开门', () => answerKnock(id, 'admit'), 'mp-primary'),
        button('拒绝', () => answerKnock(id, 'deny'), 'mp-danger'),
      ]))),
      peerList(),
      ui.photoSlot,
      el('p', { className: 'mp-muted', text: '走动时按 Y 快速聊天 · 按住 T 说话' }),
    ]);
  }

  const sharedPageButton = () => sharedWebRoom && sharedWebRoom.url && allowedRooms.includes(WEB_ROOM)
    && button(`🌐 打开房主分享的网络房页面${sharedWebRoom.title ? `（${clean(sharedWebRoom.title, 20)}）` : ''}`, () => {
      const web = webRoomApi();
      if (web && web.openRemoteUrl) { openPanel(false); web.openRemoteUrl(sharedWebRoom.url, sharedWebRoom.title); }
    }, 'mp-primary');

  function sharePage() {
    ui.shareSlot = el('div', { className: 'mp-slot' });
    ui.liveLine = el('p', { className: 'mp-live-line', role: 'status', hidden: true });
    if (isHost()) return page('share', [ui.liveLine, shareTitleField() || el('p', { className: 'mp-muted', text: '这个浏览器不支持直播，在线视频仍会自动同步' }), jukeboxSection()]);
    return page('share', [
      ui.liveLine,
      sharedPageButton(),
      el('p', { className: 'mp-muted', text: '房主放的影片和共享的电视，会自动出现在影院和网络房的大屏上。' }),
      canStreamCinema() ? shareTitleField()
        : canControlCinema() && el('p', { className: 'mp-muted', text: '房主开放了影院遥控器：走进影院，你也可以放映给大家看。' }),
      jukeboxSection(),
    ]);
  }

  function settingsPage() {
    ui.filterSlot = el('div', { className: 'mp-slot' });
    ui.link = null;
    const voice = el('section', { className: 'mp-group' }, [
      el('h3', { text: '语音与对讲' }),
      voiceSettings(),
      ui.filterSlot,
      el('p', { className: 'mp-muted', text: '按 R 切换：3D 空间随距离和门墙变化，对讲全图清晰。对讲开口有一声咔嗒，收声有一声提示音。' }),
    ]);
    if (!isHost()) {
      return page('settings', [
        el('section', { className: 'mp-group' }, [el('h3', { text: '开放区域' }), el('p', { text: allowedRooms.join('、') })]),
        voice,
      ]);
    }
    const link = ui.link = el('input', { type: 'text', readOnly: true, value: inviteLink(), 'aria-label': '邀请链接' });
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(link.value).hostname);
    // Live toggle: the relay moves guests out of rooms that close and tells everyone.
    const roomBoxes = EXTRA_ROOMS.map(room => el('input', {
      type: 'checkbox', value: room, checked: allowedRooms.includes(room),
      onchange: () => {
        const next = BASE_ROOMS.concat(roomBoxes.filter(box => box.checked).map(box => box.value));
        // Synchronously stop photo transfers before the WebSocket round-trip if any photo room was unchecked.
        if (allowedRooms.some(r => !next.includes(r))) {
          for (const peer of peers.values()) {
            if (peer.role === 'guest') peer.allowedRooms = peer.allowedRooms.filter(r => next.includes(r));
          }
          photoCall('onLocalRevoke', next);
        }
        if (!send({ type: 'update_rooms', allowedRooms: next })) {
          toast('没有连上服务器，稍后再试');
          if (ui) ui.renderKey = '';
          render();
        }
      },
    }));
    return page('settings', [
      roomGrid(roomBoxes, '开放区域（随时可开关）', '所有扩展房间默认关闭，勾选即可随时开放参观；照片仅点对点直传，日记与本地代码不会上传。'),
      el('section', { className: 'mp-group' }, [el('h3', { text: '影院遥控器' }), el('label', {}, [el('input', {
        type: 'checkbox', checked: cinemaShared, onchange: e => setCinemaSharedControl(e.target.checked),
      }), el('span', { text: ' 朋友也可以换片、暂停、调进度' })])]),
      el('section', { className: 'mp-group' }, [
        el('h3', { text: '邀请与门锁' }),
        el('div', { className: 'mp-join' }, [link, button(locked ? '🔒 解锁' : '🔓 锁门', () => send({ type: 'lock_room', locked: !locked }))]),
        locked && el('p', { className: 'mp-muted', text: '房间已锁门，新朋友暂时进不来' }),
        loopback && el('p', { className: 'mp-muted', text: '这个链接只能在本机打开。要邀请远方朋友，请用公网域名访问后再开房。' }),
        expiresAt > 0 && el('p', { className: 'mp-muted', text: `链接有效至 ${new Date(expiresAt).toLocaleTimeString()}` }),
      ]),
      voice,
    ]);
  }
  const onlineView = () => [friendsPage(), sharePage(), settingsPage()];

  const videoQuality = () => (rtcState && rtcState.videoQuality === 'smooth' ? 'smooth' : 'hd');

  // Crisp 720p (default) or data-saving 540p: single authoritative update via houseRtc,
  // which also propagates to any active Shared TV bridge and local film canvas.
  function setVideoQuality(mode) {
    const r = rtc();
    if (!r || typeof r.setVideoQuality !== 'function') return;
    const next = r.setVideoQuality(mode);
    toast(next === 'hd' ? '✨ 已切换到清晰 720p（默认）' : '⚡ 已切换到省流 540p（网络慢时更稳）');
  }

  function qualityToggle() {
    const current = videoQuality();
    const option = (mode, text) => {
      const b = button(text, () => setVideoQuality(mode), current === mode ? 'mp-primary' : '');
      b.setAttribute('aria-pressed', current === mode ? 'true' : 'false');
      return b;
    };
    const row = el('div', { className: 'mp-quality', role: 'group', 'aria-label': '直播画质' }, [
      el('span', { className: 'mp-muted', text: '画质：' }),
      option('hd', '✨ 清晰 720p（默认）'),
      option('smooth', '⚡ 省流 540p'),
    ]);
    return row;
  }

  function shareTitleField() {
    if (!rtcState || !rtcState.supported) return null;
    const native = isNativeApp();
    const input = el('input', { type: 'text', maxLength: 120, value: shareTitle, placeholder: '例如：千与千寻', autocomplete: 'off',
      oninput: () => { shareTitle = input.value; } });
    const tv = tvSupported();
    const hostTag = root.houseDesktop?.platform === 'windows' ? '🪟 Windows 小屋' : '🍎 Mac 小屋';
    const explain = native && tv
      ? `${hostTag}：在影院或网络房打开网页电视，朋友一进门就自动「📺 共享电视」——你挑片、播 B站/YouTube/抖音（含弹幕和声音），朋友实时看到同一台电视。本地影片一播放就自动直播。`
      : native
      ? `${hostTag}：YouTube/B站/抖音/Vimeo 放到影院自动同步；本地影片一播放就自动直播；投其他网页请用 Chrome 打开小屋。`
      : '📺 YouTube/B站/抖音/Vimeo 放到影院自动同步；本地影片一播放就自动直播；只有 Netflix/爱奇艺等才需要「🖥️ 投浏览器标签页」（只选那个标签页并勾选音频）。';
    // The share button itself (docked here, see dock()) starts and stops what shareMode() says; this one is
    // for what it does not offer right now.
    const mode = shareMode();
    const tabButton = !native && rtcState.shareSupported && mode !== 'tab'
      && button('🖥️ 投浏览器标签页（Netflix / 爱奇艺 / 其他网站）', () => toggleShare(true));
    return el('div', { className: 'mp-share' }, [
      el('label', { text: '📡 直播到影院/网络房时显示的片名' }, [input]),
      qualityToggle(),
      ui.shareSlot,
      !rtcState.sharing && (native && tv ? mode !== 'tv' && button(SHARE_LABELS.tv, () => toggleShare(false)) : tabButton),
      native && tv && guestForcedLive && button('✨ 本地原画同步', resumeAutoDirect),
      isHost() && lastState && lastState.room === WEB_ROOM && button('🌐 把当前网络房页面分享给朋友', () => {
        if (tvShare) { toast('📺 共享电视进行中，朋友已经在实时看你的网络房屏幕'); return; }
        const web = webRoomApi();
        if (web && web.shareCurrentPage && web.shareCurrentPage()) toast('已分享当前网络房页面给朋友');
        else toast('请先在网络房里打开一个页面');
      }),
      fold('怎样一起看？', [el('p', { className: 'mp-muted', text: explain })]),
    ]);
  }

  function render() {
    if (!ui) return;
    ui.trigger.textContent = knocks.size ? `🌐 联机 (${knocks.size})`
      : status === 'reconnecting' ? '🌐 重连中…' : isOnline() ? `🌐 联机中 · ${peers.size + 1}` : '🌐 联机';
    ui.trigger.classList.toggle('mp-alert', knocks.size > 0);
    if (!isOnline()) onTab = 'friends';                  // the next room starts there
    placeChat();
    renderSelfSpeak();
    if (!isOnline()) { ui.log.replaceChildren(); ui.history.replaceChildren(); closeQuickChat(false); }
    ui.status.textContent = status === 'reconnecting' ? '重连中…' : !isOnline() ? '未联机' : isHost() ? `● 房主 · ${peers.size + 1} 人在线` : '● 做客中';
    ui.status.classList.toggle('mp-on', isOnline());
    renderPing();
    renderVoice();
    // Only rebuild on real changes, so a half-typed form is not wiped.
    const key = isOnline()
      ? JSON.stringify([role, roomId, hostName, locked, [...knocks], [...peers], [...awayPeers], allowedRooms, voiceKey(), guestForcedLive, shareMode(),
        canStreamCinema(), canControlCinema(), lastState?.room === WEB_ROOM, sharedWebRoom && [sharedWebRoom.url, sharedWebRoom.title]]) : `${status}|${notice}`;
    if (key === ui.renderKey) { dock(); refreshCards(); refreshJukeboxPanel(); return; }
    ui.renderKey = key;
    ui.cards = ui.photoSlot = ui.shareSlot = ui.filterSlot = ui.juke = ui.liveLine = null;
    ui.pages = {};
    renderStrip();
    let view;
    if (status === 'connecting') view = [el('p', { text: '正在连接…' }), button('取消', () => teardown(''))];
    else if (status === 'reconnecting') view = [
      el('p', { className: 'mp-muted', text: '你的位置会保留 5 分钟，连上后自动回到房间，不用重新敲门。' }),
      button('放弃重连', () => teardown('已放弃重连'), 'mp-danger')];
    else if (status === 'knocking') view = [el('p', { text: '敲门中，等房主开门…' }), button('不等了', () => teardown(''))];
    else if (isOnline()) view = onlineView();
    else view = createView();
    ui.body.replaceChildren(...[notice && el('p', { className: 'mp-notice', text: notice }), ...view].filter(Boolean));
    if (isOnline()) pickTab(onTab);
    dock();
    refreshCards();
    renderKnockDialog();
  }

  function voiceKey() {
    if (!rtcState) return '';
    return [rtcState.supported, rtcState.hasTurn, rtcState.relayOnly, rtcState.shareSupported, rtcState.sharing, rtcState.shareKind,
      rtcState.videoQuality,
      ...rtcState.remotePeers.map(p => `${p.peerId}:${p.mic}:${p.muted}`)].join('|');
  }

  // Round trip to the relay, and while voice is in use which way it is asked to travel.
  function renderPing() {
    if (!ui || !ui.ping) return;
    // A direct round trip when there is one (not while everything is forced through TURN), else the relay's.
    const direct = isOnline() && !rtcState?.relayOnly ? rtc()?.p2pRtt?.() : null;
    const known = isOnline() && (rtt !== null || Number.isFinite(direct));
    ui.ping.hidden = !known;
    if (!known) return;
    const ms = Math.round(Number.isFinite(direct) ? direct : rtt);
    const voice = rtcState && (rtcState.micOpen || (rtcState.remotePeers || []).some(p => p.mic));
    const path = voice && rtcState.relayOnly ? ' · 中继稳定' : '';
    const text = Number.isFinite(direct) ? `⚡ P2P 直连 ${ms}ms` : `${ms < 80 ? '🟢' : ms < 180 ? '🟡' : '🔴'} 中继 ${ms}ms${path}`;
    if (ui.ping.textContent !== text) ui.ping.textContent = text;
  }

  // Voice / share / postcard row in the chat bar: updated in place, never rebuilt.
  function renderVoice() {
    if (!ui || !ui.voice) return;
    refreshCards();
    refreshLiveLine();
    renderPing();
    if (ui.voice.radio) {
      const on = radioOn(), filtered = root.houseSpatialVoice?.radioFilter?.() !== false;
      const supported = !!(rtcState && rtcState.supported), docked = ui.voice.row.parentNode === ui.deck;
      // Floating: one button that names the mode. In the panel: both modes side by side.
      ui.voice.radio.hidden = !supported || docked;
      ui.voice.modes.hidden = !supported || !docked;
      ui.voice.mode3d.setAttribute('aria-pressed', String(!on));
      ui.voice.modeRadio.setAttribute('aria-pressed', String(on));
      ui.voice.radio.textContent = on ? '📻 对讲机 (R)' : '🎧 空间语音 (R)';
      ui.voice.radio.setAttribute('aria-pressed', String(on));
      ui.voice.radio.classList.toggle('mp-live', on);
      ui.voice.filter.hidden = !supported || !(on || docked) || !root.houseSpatialVoice;
      ui.voice.filter.textContent = filtered ? '电台滤镜：开' : '电台滤镜：原声';
    }
    const s = rtcState;
    const supported = !!(s && s.supported);
    const v = ui.voice;
    v.row.hidden = !isOnline();
    v.mic.hidden = v.ptt.hidden = !supported || !(s && s.micSupported);
    // The host's share button always says what a click will do (see shareMode()).
    const mode = shareMode();
    v.share.hidden = mode === 'hidden';
    if (mode !== 'hidden') {
      const label = SHARE_LABELS[mode];
      if (v.share.textContent !== label) v.share.textContent = label;
      if (v.share.title !== SHARE_HINTS[mode]) v.share.title = SHARE_HINTS[mode];
    }
    v.share.classList.toggle('mp-live', mode === 'stop' || mode === 'tvstop');
    v.share.classList.toggle('mp-synced', mode === 'synced');
    v.share.setAttribute('data-mode', mode);
    if (s) {
      const micText = s.micOpen ? (s.speaking ? '🎙️ 说话中' : '🎙️ 已开麦') : '🎙️ 点击开麦';
      if (v.mic.textContent !== micText) v.mic.textContent = micText;
      v.mic.setAttribute('aria-pressed', String(!!s.micOpen));
      v.mic.classList.toggle('mp-live', !!s.micOpen);
      v.mic.classList.toggle('mp-speaking', !!s.speaking);
      v.ptt.classList.toggle('mp-live', !!s.ptt);
      v.ptt.setAttribute('aria-pressed', String(!!s.ptt));
    }
  }

  function buildVoiceRow() {
    const mic = button('🎙️ 点击开麦', toggleMicUi);
    mic.setAttribute('aria-pressed', 'false');
    mic.title = '开关麦克风（默认关闭）';
    const ptt = el('button', { type: 'button', text: '🗣️ 按住说话 (T)', title: '按住说话，也可按住键盘 T' });
    const down = event => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      if (ptt.setPointerCapture && event.pointerId !== undefined) {
        try { ptt.setPointerCapture(event.pointerId); } catch {}
      }
      if (rtc()) rtc().setPushToTalk(true);
    };
    const up = () => { if (rtc()) rtc().setPushToTalk(false); };
    ptt.addEventListener('pointerdown', down);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) ptt.addEventListener(type, up);
    ptt.addEventListener('keydown', event => {
      if ((event.code === 'Space' || event.code === 'Enter') && !event.repeat && rtc()) rtc().setPushToTalk(true);
    });
    ptt.addEventListener('keyup', event => { if (event.code === 'Space' || event.code === 'Enter') up(); });
    const radio = button('🎧 空间语音 (R)', toggleRadio);
    radio.title = '空间语音：随距离和门墙变化；对讲机：全图清晰';
    radio.setAttribute('aria-pressed', 'false');
    const mode3d = button('3D 空间', () => { if (radioOn()) toggleRadio(); });
    const modeRadio = button('📻 对讲', () => { if (!radioOn()) toggleRadio(); });
    const modes = el('div', { className: 'mp-modes', role: 'group', 'aria-label': '语音模式 (R)', hidden: true }, [mode3d, modeRadio]);
    const filter = button('电台滤镜：开', toggleRadioFilter);
    filter.hidden = true;
    const share = button(SHARE_LABELS.tab, () => toggleShare(false));
    share.hidden = true;
    const photo = button('📸 拍张合影', takePostcard);
    photo.title = '把此刻的画面做成明信片，只保存在本机';
    const row = el('div', { className: 'mp-voice', hidden: true }, [mic, ptt, radio, modes, filter, share, photo]);
    return { row, mic, ptt, radio, modes, mode3d, modeRadio, filter, share, photo };
  }

  function openPanel(open) {
    if (!ui) return;
    ui.panel.hidden = !open;
    ui.trigger.setAttribute('aria-expanded', String(open));
    if (open) render();                                  // what a guest may do here depends on the room they are in
    dock();
  }
  // Closed by the player: back to mouse-look if they were immersed.
  function closePanel() {
    if (!ui) return;
    ui.panel.contains?.(document.activeElement) && document.activeElement.blur?.();
    openPanel(false);
    root.houseImmersion?.relock?.();
  }
  function togglePanel() {
    if (!ui) return;
    if (ui.panel.hidden) openPanel(true); else closePanel();
  }

  // One set of voice and chat controls: floating when the panel is shut, inside it when open. There the
  // microphone and the voice mode stay in the bar above the tabs; the rest goes to the page it belongs to.
  function dock() {
    if (!ui || !ui.voice) return;
    const inside = !ui.panel.hidden && isOnline(), v = ui.voice, row = v.row;
    if (inside) {
      if (row.parentNode !== ui.deck) ui.deck.appendChild(row);
      if (ui.chatBar.parentNode !== ui.panel) ui.panel.appendChild(ui.chatBar);
      for (const [node, slot] of [[v.photo, ui.photoSlot], [v.share, ui.shareSlot], [v.filter, ui.filterSlot]]) {
        const home = slot || row;
        if (node.parentNode !== home) home.appendChild(node);
      }
    } else {
      if (row.parentNode !== ui.chatBar) ui.chatBar.insertBefore?.(row, ui.emotes);
      if ([v.filter, v.share, v.photo].some(node => node.parentNode !== row)) for (const node of [v.filter, v.share, v.photo]) row.appendChild(node);
      if (ui.chatBar.parentNode !== document.body) document.body.appendChild(ui.chatBar);
    }
    ui.chatBar.classList.toggle('mp-docked', inside);
    placeChat();
    renderVoice();
  }
  // In the panel the chat belongs to the friends page.
  function placeChat() {
    ui.chatBar.hidden = !isOnline() || (ui.chatBar.classList.contains('mp-docked') && onTab !== 'friends');
  }

  // Y while walking: one line at the bottom, Enter sends, Esc gives up, and straight back to the house.
  function quickChat() {
    if (!ui) return false;
    if (!isOnline()) { toast('联机后可按 Y 聊天'); return true; }
    if (!ui.quick) {
      const input = el('input', { type: 'text', maxLength: 140, placeholder: '说点什么… Enter 发送 · Esc 取消',
        autocomplete: 'off', 'aria-label': '快捷聊天' });
      const bar = el('div', { id: 'quickChatBar', hidden: true }, [input]);
      input.addEventListener('keydown', event => {
        event.stopPropagation();
        if (event.isComposing || event.keyCode === 229) return;      // the IME owns Enter and Esc
        if (event.code === 'Enter' || event.code === 'NumpadEnter') {
          event.preventDefault();
          const text = clean(input.value, 140);
          if (text && isOnline()) {
            if (!allowRate('chat')) return;
            send({ type: 'chat', text });
          }
          closeQuickChat(true);
        } else if (event.code === 'Escape') {
          event.preventDefault();
          closeQuickChat(true);
        }
      });
      input.addEventListener('blur', () => closeQuickChat(false));
      document.body.appendChild(bar);
      ui.quick = { bar, input };
    }
    releasePttKey();
    if (typeof clearKeys === 'function') clearKeys();
    root.houseUnlockPointer?.();
    ui.quick.input.value = '';
    ui.quick.bar.hidden = false;
    ui.quick.input.focus?.();
    return true;
  }
  function closeQuickChat(resume) {
    if (!ui || !ui.quick || ui.quick.bar.hidden) return false;
    ui.quick.bar.hidden = true;
    ui.quick.input.blur?.();
    if (resume) root.houseImmersion?.relock?.();
    return true;
  }

  function closeKnockDialog() {
    if (ui && ui.knock) ui.knock.remove();
    if (ui) ui.knock = null;
  }

  function renderKnockDialog() {
    if (!ui || !ui.knock) return;
    const state = ui.knockState;
    state.textContent = status === 'connecting' ? '正在连接…'
      : status === 'knocking' ? '敲门中，等房主开门…' : notice;
    ui.knockButton.disabled = status !== 'offline';
  }

  function cancelKnockDialog() {
    if (!isOnline()) teardown('');
    closeKnockDialog();
  }

  function showKnockDialog() {
    const fields = identityFields('小客人');
    ui.knockState = el('p', { className: 'mp-notice', role: 'status' });
    ui.knockButton = button('敲门', () => {
      const me = fields.read();
      myName = me.name;
      myShirt = me.shirt;
      connect(me.url, { type: 'knock', roomId: invite.roomId, inviteCode: invite.inviteCode, name: me.name, shirt: me.shirt });
    }, 'mp-primary');
    ui.knock = el('div', { id: 'mpKnock', role: 'dialog', 'aria-label': '敲门进入朋友的家' }, [
      el('h2', { text: '🚪 去朋友家做客' }),
      ...fields.nodes,
      ui.knockState,
      el('div', { className: 'mp-row' }, [
        ui.knockButton,
        button('先不去', cancelKnockDialog),
      ]),
    ]);
    guardKeys(ui.knock);
    document.body.appendChild(ui.knock);
  }

  function toast(text) {
    if (!ui) return;
    // Show above a modal dialog (cinema screen) if one is open.
    const parent = document.querySelector('dialog[open]') || document.body;
    if (ui.toast.parentNode !== parent) parent.appendChild(ui.toast);
    ui.toast.textContent = text;
    ui.toast.hidden = false;
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => { ui.toast.hidden = true; }, 3500);
  }

  function addLog(name, text) {
    if (!ui) return;
    const line = el('div', {}, [el('b', { text: `${name}：` }), el('span', { text })]);
    ui.log.appendChild(line);
    ui.history.appendChild(el('div', {}, [el('b', { text: `${name}：` }), el('span', { text })]));
    while (ui.history.childElementCount > 40) ui.history.firstElementChild.remove();
    ui.history.scrollTop = ui.history.scrollHeight;
    while (ui.log.childElementCount > 4) ui.log.firstElementChild.remove();
    setTimeout(() => line.remove(), 9000);
  }

  function allowRate(kind) {
    const t = Date.now();
    rates[kind] = rates[kind].filter(at => t - at < 5000);
    if (rates[kind].length >= 5) {
      toast('发得太快啦，稍等一下');
      return false;
    }
    rates[kind].push(t);
    return true;
  }

  function buildUi() {
    const trigger = button('🌐 联机', () => openPanel(ui.panel.hidden));
    trigger.id = 'mpTrigger';
    const bar = el('div', { id: 'mpBar' }, [trigger]);
    const body = el('div', { className: 'mp-body' });
    const strip = el('div', { id: 'mpStrip', className: 'mp-strip', hidden: true });
    const deck = el('div', { id: 'mpDeck', className: 'mp-deck', hidden: true });
    const tabs = TABS.map(([id, text]) => {
      const b = button(text, () => pickTab(id), 'mp-tab');
      b.id = 'mpTab-' + id;
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-controls', 'mpPage-' + id);
      return b;
    });
    const tabRow = el('div', { id: 'mpTabs', className: 'mp-tabs', role: 'tablist', 'aria-label': '联机面板', hidden: true }, tabs);
    tabRow.addEventListener('keydown', event => {
      const step = event.code === 'ArrowRight' ? 1 : event.code === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      event.stopPropagation();
      const at = TABS.findIndex(t => t[0] === onTab);
      pickTab(TABS[(at + step + TABS.length) % TABS.length][0], true);
    });
    const statusPill = el('span', { className: 'mp-status', text: '未联机' });
    const pingPill = el('span', { className: 'mp-status', hidden: true, title: '到服务器的往返延迟' });
    const panel = el('div', { id: 'mpPanel', hidden: true, role: 'dialog', 'aria-label': '联机与好友' }, [
      el('div', { className: 'mp-row mp-head' }, [el('h2', { text: '联机与好友' }), statusPill, pingPill, button('✕ (O / Esc)', closePanel, 'mp-close')]),
      strip, deck, tabRow, body,
    ]);
    const input = el('input', { type: 'text', maxLength: 140, placeholder: '说点什么…', autocomplete: 'off', 'aria-label': '聊天内容' });
    const form = el('form', {
      onsubmit: event => {
        event.preventDefault();
        const text = clean(input.value, 140);
        if (!text || !isOnline() || !allowRate('chat')) return;
        send({ type: 'chat', text });
        input.value = '';
        input.blur();
      },
    }, [input, el('button', { type: 'submit', text: '发送' })]);
    const emotes = el('div', { className: 'mp-emotes' }, Object.entries(EMOTES).map(([kind, icon]) => {
      const b = button(icon, () => { if (isOnline() && allowRate('emote')) send({ type: 'emote', kind }); });
      b.setAttribute('aria-label', kind);
      return b;
    }));
    const log = el('div', { className: 'mp-log', 'aria-live': 'polite' });
    const voice = buildVoiceRow();
    const history = el('div', { className: 'mp-history' });
    const chatBar = el('div', { id: 'mpChatBar', hidden: true }, [log, history, voice.row, emotes, form]);
    if (!document.getElementById('mpOverlay')) document.body.appendChild(el('div', { id: 'mpOverlay' }));
    ui = { trigger, panel, body, strip, deck, tabRow, tabs, pages: {}, link: null, chatBar, log, toast: el('div', { id: 'mpToast', hidden: true, role: 'status' }),
      selfSpeak: el('div', { id: 'mpSelfSpeak', hidden: true, role: 'status' }),
      toastTimer: 0, renderKey: '', knock: null, voice, status: statusPill, ping: pingPill, history, emotes, cards: null, photoSlot: null, shareSlot: null, filterSlot: null, quick: null };
    guardKeys(panel);
    guardKeys(chatBar);
    guardKeys(trigger);
    document.body.append(bar, panel, chatBar, ui.toast, ui.selfSpeak);
    root.houseChristmas?.onHatEvent?.(sendXmasHat);
    root.addEventListener('keydown', onKeyDown);
    root.addEventListener('keyup', event => { if (event.code === 'KeyT') releasePttKey(); });
    root.addEventListener('blur', releasePttKey);
    // A refresh looks just like closing the page. Keep the place: a refreshed page walks back in (init()).
    root.addEventListener('pagehide', () => {
      if (status === 'offline') return;
      touchSession();
      teardown('', !!resumeInfo);
    });
    root.addEventListener('pageshow', event => { if (event && event.persisted) resumeSaved(); });
    render();
    renderVoice();
  }

  function init() {
    if (ui || typeof document === 'undefined' || !document.body || !document.createElement) return;
    buildUi();
    if (typeof location !== 'undefined' && typeof URLSearchParams === 'function') {
      const query = new URLSearchParams(location.search);
      const room = query.get('room'), code = query.get('invite');
      const valid = v => /^[a-f0-9]{8,64}$/i.test(v || '');
      if (valid(room) && valid(code)) invite = { roomId: room, inviteCode: code };
    }
    if (!resumeSaved() && invite) showKnockDialog();
  }

  function handleEscape() {
    if (!ui) return false;
    if (closeQuickChat(true)) return true;
    if (ui.knock) { cancelKnockDialog(); return true; }
    if (ui.panel && !ui.panel.hidden) { closePanel(); return true; }
    return false;
  }

  // Everyone in the room, self included, in an order every client agrees on (gifts are dealt by it).
  const peerOrder = () => (isOnline() ? [peerId, ...peers.keys()].sort()
    .map(id => ({ peerId: id, isSelf: id === peerId })) : []);

  root.houseNet = Object.freeze({
    peerOrder, getPeersSnapshot: peerOrder,
    isOnline, isHost, isGuest, enterTable, leaveTable, canControlCinema, canStreamCinema, liveLine, resumeAutoDirect, requestLiveTv,
    connectionState: () => status,
    selfId: () => (isOnline() ? peerId : ''), isLiveForced: () => guestForcedLive, canEnterRoom, notifyRoomLocked, claimSeat, releaseSeat, sendCinemaState, sendWebRoomState, sendStereoState, tick, init,
    sendPianoNote, sendPetCat, sendChessAction, peerName: id => (id && id === peerId ? myName : nameOf(id)), stopShareForPrivacy, handleEscape, sendXmasHat, toggleMic: toggleMicUi, onVoice,
    currentSub, peerAllowedRooms, allowedRoomList, hostPeerId,
    requestLiveTv, isTvHandlingSite,
    sendTableMsg, onTableMsg, onTableContext, getTableContext,
    keepAliveTick,
    requestSong, playQueuedSong, removeQueuedSong, clearSongQueue, getSongQueue,
    startMusicBroadcast, stopMusicBroadcast, isMusicBroadcasting, musicShareKind,
    setBoombox, isBoombox,
    onNotice, pendingKnocks, answerKnock, openPanel, onlineCount: () => (isOnline() ? peers.size + 1 : 0),
    radioOn, toggleRadio, toggleRadioFilter,
    togglePanel, quickChat, mapFriends,
  });

  if (typeof document !== 'undefined') {
    if (root.addEventListener) {
      root.addEventListener('house:tv-audio-status', e => {
        if (e && e.detail === 'denied' && isHost()) {
          toast('🔊 需要系统权限才能实时传声：系统设置 → 隐私与安全性 → 录屏与系统录音 → 勾选「我的小屋」后重开');
        }
      });
    }
    // index.html inserts the scripts after first paint: wait until home.js has run too.
    if (root.__houseBooting) root.addEventListener('house:scripts-ready', init, { once: true });
    else if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
  }
})();
