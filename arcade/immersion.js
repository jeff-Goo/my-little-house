// Global immersion: one mouse-look state machine, one "what does E do here", the Esc hub and the
// live alert pills. Loaded after home.js. All text goes through textContent.
'use strict';

// ---------------------------------------------------------------- what E does here
// The one place that decides it: the E key runs current().run(), #usePrompt draws current().verb.
const houseInteract = (() => {
  const TOWN = { directory: '看地图', 'star-trophy': '看奖杯', 'sunset-circuit': '去飙车', 'liars-tavern': '进酒馆',
    'splash-dash': '打水仗', 'fire-ice': '去冒险', 'starlight-arena': '进入砂城' };
  const ZONE = { 'postal-arcade': '寄晚霞信', 'citrus-market': '调橘花香', 'swallow-lock': '敲水闸铃',
    'glass-orchard': '唤醒月果', 'firefly-marsh': '放飞萤灯', 'skyship-yard': '试航云帆', 'star-post': '寄往星空' };
  const PROP = { seat: '坐下', fire: '添柴', tea: '斟茶', guitar: '拨弦', vinyl: '放唱片', library: '抽书签' };
  const WORK = { 音乐室: '弹钢琴', 编程室: '写笔记', 花园: '种花' };
  const act = (id, verb, run) => ({ id, key: 'E', verb: String(verb).slice(0, 6), run });
  const propVerb = at => !at.target ? '起身' : PROP[at.target.kind] || at.target.verb;

  // Nothing answers E while a menu, dialog, screen or game has the keyboard.
  const busy = () => menuOpen || playing || switching || desk.open || shown >= 0 ||
    typeof mediaRooms !== 'undefined' && mediaRooms.overlayOpen() ||
    typeof housePiano !== 'undefined' && housePiano.isOpen() ||
    typeof houseStudy !== 'undefined' && houseStudy.isOpen() ||
    typeof houseChess !== 'undefined' && houseChess.isOpen();

  // Within reach of the grand piano or its bench. Without the villa layout anywhere in the room counts.
  const gap = ([x0, x1, z0, z1]) => Math.hypot(Math.max(x0 - kid.x, 0, kid.x - x1), Math.max(z0 - kid.z, 0, kid.z - z1));
  const footprints = room => typeof houseIndoorVilla !== 'undefined' ? houseIndoorVilla.LAYOUT?.footprints?.[room] : null;
  const byPiano = () => {
    const f = footprints('音乐室');
    return !f || gap(f.piano) <= 1.4 || gap(f.bench) <= 1.4;
  };
  // The study's writing desk, its chair, or the floor in front of the north-wall reading screen.
  const atStudy = () => {
    const f = footprints('日记室');
    return !!f && (gap(f.desk) <= 1.2 || gap(f.deskChair) <= 1.2) || kid.z < -3.4 && kid.x > -2.9 && kid.x < 1.5;
  };

  // In the order the E key has always tried them.
  function current() {
    if (typeof kid === 'undefined' || busy()) return null;
    if (scene === '影院' && kid.seated) return null;       // the pure seated view: nothing answers E
    const door = typeof nearbyDoor === 'function' ? nearbyDoor() : null;
    if (door) return act(`door:${door.name}:${!!door.open}`, door.reserved ? '看看门' : door.open ? '关上门' : '推开门', () => toggleDoor(door));
    // A gift or a hat lying here, in the town or in the hall, comes before what stands around it.
    const xmas = typeof houseChristmas !== 'undefined' ? houseChristmas?.nearest(kid.x, kid.z, scene) : null;
    if (xmas && xmas.kind !== 'bell' && !kid.seated) return act(xmas.id, xmas.verb, xmas.run);
    const wish = typeof houseLanterns !== 'undefined' ? houseLanterns?.action?.() : null;
    const lantern = () => houseLanterns.performAction();
    if (wish?.kind === 'release') return act('lantern:release', '放飞灯', lantern);
    if (typeof houseStereo !== 'undefined' && houseStereo.action?.()) return act('stereo', '听音乐', () => houseStereo.openDesk());
    // The holly wand by the hearth (hogwarts-magic.js); it stands where no other prop answers.
    const spell = typeof houseWizardry !== 'undefined' && !kid.seated ? houseWizardry.action?.(kid, scene) : null;
    if (spell) return act(spell.id, spell.verb, spell.run);
    if (scene === '大厅' && kid.z > 21.5) {
      const spot = typeof houseTownGames !== 'undefined' ? houseTownGames.nearest(kid.x, kid.z) : null;
      if (spot) return act('town:' + spot.id, TOWN[spot.id] || '看看', () => houseTownGames.activate(spot.id));
      const zone = typeof houseTownZones !== 'undefined' ? houseTownZones.nearestAction?.(kid.x, kid.z) : null;
      if (zone) return act('zone:' + zone.id, ZONE[zone.id] || zone.label.zh, () => houseTownZones.activate(zone.id));
      if (xmas) return act(xmas.id, xmas.verb, xmas.run);             // the wishing bell
    }
    const chess = scene === '日记室' && !kid.seated && typeof houseChess !== 'undefined' ? houseChess.nearSeat(kid.x, kid.z) : null;
    if (chess) return act('chess:' + chess, '坐下对弈', () => houseChess.open(chess));
    const at = typeof indoorFocus === 'function' ? indoorFocus() : null;
    const media = typeof mediaRooms !== 'undefined' ? mediaRooms.engine(scene) : null;
    const portal = typeof mediaRooms !== 'undefined' && scene === '大厅' && mediaRooms.nearbyPortal(kid.x, kid.z);
    if (media || portal) {
      const verb = at ? propVerb(at) : portal ? '进房间'
        : media.verb ? media.verb(kid) : (scene === '网络房' ? '上网' : '放映');
      if (verb) return act(`media:${scene}:${verb}`, verb, () => useScene());
    }
    const prop = () => act(`prop:${at.target?.id || 'stand'}`, propVerb(at), () => indoorUse());
    if (kid.seated && at) return prop();
    if (scene === '日记室' && !at && !byChair() && atStudy()) return act('room:日记室:study', '阅读', () => useScene());
    if (WORK[scene] && (scene !== '音乐室' || at || byPiano()) || byChair()) {
      const verb = at ? propVerb(at) : byChair() ? '读日记' : WORK[scene];
      return act(`room:${scene}:${at?.target?.id || verb}`, verb, () => useScene());
    }
    if (at) return prop();
    if (typeof inRoom === 'function' && inRoom() && typeof focus !== 'undefined' && focus?.type === 'lift') {
      return act('lift', '乘电梯', () => openLiftSelector());
    }
    if (wish) return act('lantern:' + wish.kind, wish.kind === 'stand' ? '写心愿' : '看心愿', lantern);
    if (typeof companion !== 'undefined' && companion.canPet?.()) return act('pet', '摸团子', () => companion.tryPet());
    if (!scene && typeof near !== 'undefined' && near?.game && !(typeof inRoom === 'function' && inRoom())) {
      const machine = near;
      return act('cabinet:' + machine.game.id, '开始游戏', () => open(machine));
    }
    return null;
  }
  return Object.freeze({ current, byPiano });
})();

// ---------------------------------------------------------------- alerts
// Top-centre pills, above games too. push() is for anyone (chat today, calls later):
// { text, ms, keys: [{ code, label, run }], urgent }. An item with keys or `urgent` stays until dismissed.
const houseAlerts = (() => {
  const MAX = 2, GUARD = 400, items = [];
  let nextId = 0, painted = '';
  const now = () => performance.now();
  const box = () => typeof document !== 'undefined' ? document.getElementById('houseAlerts') : null;
  const inGame = () => typeof playing !== 'undefined' && !!playing;
  const immersed = () => !!(typeof window !== 'undefined' && window.houseLook?.locked());
  // Outside immersion and games the house's own toast and panel already say it.
  const onScreen = () => immersed() || inGame();
  const typing = target => {
    const a = target?.tagName ? target : document.activeElement;
    return !!(a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable));
  };

  function push({ text, ms = 3000, ttl = ms, keys = null, urgent = false, id = null, kind = '' } = {}) {
    const key = id ?? 'alert' + ++nextId;
    const item = { id: key, kind, text: String(text ?? ''), keys, urgent: urgent || !!keys, until: urgent || keys ? Infinity : now() + ttl, since: 0 };
    const at = items.findIndex(i => i.id === key);
    if (at >= 0) items[at] = item; else items.push(item);
    paint();
    return Object.freeze({ id: key, dismiss: () => dismiss(key) });
  }
  function dismiss(id) {
    const at = items.findIndex(i => i.id === id);
    if (at < 0) return false;
    items.splice(at, 1);
    paint();
    return true;
  }
  // Knocks follow net.js's own list, so an answer from the panel or the hub clears the pill too.
  function knocks() {
    return typeof window !== 'undefined' ? window.houseNet?.pendingKnocks?.() || [] : [];
  }
  function syncKnocks() {
    const waiting = knocks(), first = waiting[0], at = items.findIndex(i => i.knock);
    if (at >= 0 && (!first || items[at].knock !== first.id)) items.splice(at, 1);
    if (!first) return;
    let item = items.find(i => i.knock === first.id);
    if (!item) {
      const answer = type => () => window.houseNet.answerKnock(first.id, type);
      item = { id: 'knock:' + first.id, knock: first.id, urgent: true, until: Infinity, since: 0,
        keys: [{ code: 'KeyY', label: '开门', run: answer('admit') }, { code: 'KeyN', label: '拒绝', run: answer('deny') }] };
      items.unshift(item);
    }
    item.text = `🔔 ${first.name} 正在敲门`;
    item.more = waiting.length - 1;
  }
  // Knocks first, then calls and other urgent items, then the newest. A walkie-talkie call
  // is shown with a map or a panel open too: nothing else would say it.
  function visible() {
    const rank = i => i.knock ? 2 : i.urgent || i.kind === 'radio' ? 1 : 0;
    return [...items].reverse().filter(i => onScreen() || i.kind === 'radio').sort((a, b) => rank(b) - rank(a)).slice(0, MAX);
  }
  function paint() {
    const root = box();
    if (!root) return;
    const show = visible(), game = inGame(), at = now();
    for (const item of items) {
      if (!show.includes(item)) item.since = 0;
      else if (!item.since) item.since = at;
    }
    const sig = JSON.stringify([game, show.map(i => [i.id, i.text, i.more || 0])]);
    if (sig === painted) return;
    painted = sig;
    root.replaceChildren();
    const make = (tag, parent, cls, text) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      parent.appendChild(node);
      return node;
    };
    for (const item of show) {
      const pill = make('div', root, 'house-pill' + (item.keys ? ' knock' : item.kind === 'radio' ? ' radio' : ''));
      if (item.keys) pill.setAttribute('role', 'alert');
      make('span', pill, 'house-pill-text', item.text);
      if (item.more > 0) make('span', pill, 'house-pill-more', '+' + item.more);
      if (!item.keys) continue;
      // A running game owns the keyboard: say so, and offer no keys.
      if (game) make('span', pill, 'house-pill-note', '退出游戏后处理');
      else for (const k of item.keys) {
        const hint = make('span', pill, 'house-pill-key');
        make('kbd', hint, '', k.code.replace('Key', ''));
        make('span', hint, '', k.label);
      }
    }
  }
  function tick() {
    const at = now();
    for (let i = items.length - 1; i >= 0; i--) if (items[i].until <= at) items.splice(i, 1);
    syncKnocks();
    paint();
  }
  // Y / N and friends: only while immersed, on a pill that has been in view long enough to read.
  function key(e) {
    if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
    if (!immersed() || inGame() || typing(e.target)) return false;
    for (const item of visible()) {
      const k = item.keys?.find(k => k.code === e.code);
      if (!k || !item.since || now() - item.since < GUARD) continue;
      e.preventDefault();
      e.stopImmediatePropagation?.();
      if (!item.knock) dismiss(item.id);
      k.run();
      tick();
      return true;
    }
    return false;
  }
  function onNotice(n) {
    if (!n || !onScreen() || n.type === 'knock') return tick();
    const name = n.name || '朋友';
    if (n.type === 'chat') push({ text: `${name}：${n.text}`.slice(0, 40), ms: 5000 });
    else push({ text: n.type === 'emote' ? `${name} ${n.icon}` : n.type === 'join' ? `${name} 👋 进来了` : `${name} 👋 离开了`, ms: 3000 });
  }
  return Object.freeze({ push, dismiss, tick, key, onNotice, typing });
})();

// ---------------------------------------------------------------- the state machine and the hub
// MENU → IMMERSED ⇄ HUB / SURFACE. `want` = the player should be immersed. When it is true and whatever
// blocked the mouse goes away, the mouse is locked once.
const houseImmersion = (() => {
  let want = false, hubOpen = false, wasBlocked = true, soundOpen = false, promptId = null, retriedAt = -1e9, hudSig = '', cardSig = '';
  const doc = () => typeof document !== 'undefined' ? document : null;
  const byId = id => doc()?.getElementById(id) || null;
  const look = () => typeof window !== 'undefined' ? window.houseLook : null;
  const finePointer = () => !window.matchMedia || window.matchMedia('(any-pointer: fine)').matches;
  // A mouse is what immersion is for; a touch screen keeps its own HUD.
  let mouse = typeof window !== 'undefined' && finePointer() && !window.matchMedia?.('(pointer: coarse)').matches;
  const surface = () => !!look()?.surface();
  const locked = () => !!look()?.locked();
  const playingGame = () => typeof playing !== 'undefined' && !!playing;

  // ------------------------------------------------------------ holding Alt / Command: the cursor, for a moment
  // Down: mouse-look lets go of the cursor, nothing else happens. Up: it takes it back, unless the hold turned
  // out to be a shortcut (⌘C, Alt+Tab), or something that needs the cursor was opened meanwhile.
  // Alt with a letter is no shortcut here: walking on while pointing at something is what the key is for.
  const holdKey = code => /^(Alt|Meta|OS)(Left|Right)$/.test(code || '');
  let held = '', holdSpoilt = false;
  function holdDown(code) {
    if (!holdKey(code)) return false;
    if (held) {
      if (code !== held) holdSpoilt = true;               // ⌘⌥ together starts a system shortcut
      return true;
    }
    if (!locked() || menuOpen || hubOpen || playingGame()) return false;
    held = code;
    holdSpoilt = false;
    // macOS never says that a key was let go while Command is down: nobody may keep walking on it.
    if (!code.startsWith('Alt') && typeof clearKeys === 'function') clearKeys();
    look()?.unlock();
    return true;
  }
  function holdOther(code) {
    if (held && !holdKey(code) && (!held.startsWith('Alt') || /^(Tab|Escape|Space|Enter|NumpadEnter|F\d+)$/.test(code || ''))) holdSpoilt = true;
  }
  function holdUp(code) {
    if (!held || code !== held) return false;
    const back = !holdSpoilt;
    held = '';
    holdSpoilt = false;
    if (back && want && !hubOpen && !locked()) lock();     // lock() itself refuses while anything needs the cursor
    return true;
  }
  // The window lost focus: whatever key was down, its release will never be heard.
  function holdReset() { held = ''; holdSpoilt = false; }

  function state() {
    if (menuOpen) return 'MENU';
    if (hubOpen) return 'HUB';
    return locked() ? 'IMMERSED' : 'SURFACE';
  }
  function lock() {
    const l = look();
    return !!l && mouse && l.lock() !== false;
  }
  // The house was entered, or 继续漫游 was chosen.
  function enter() {
    want = mouse;                                         // touch is never immersed
    closeHub();
    lock();
    wasBlocked = !!look()?.blocked();
  }
  function openHub() {
    if (hubOpen || menuOpen || playingGame() || !byId('houseHub')) return false;
    want = false;
    hubOpen = true;
    holdReset();
    soundOpen = false;
    if (typeof clearKeys === 'function') clearKeys();
    look()?.unlock();
    wasBlocked = true;
    renderHub(true);
    return true;
  }
  function closeHub() {
    if (!hubOpen) return false;
    hubOpen = false;
    const hub = byId('houseHub');
    if (hub) hub.hidden = true;
    doc()?.body?.classList.remove('hub-open');
    doc()?.activeElement?.blur?.();
    return true;
  }
  // The native lock was lost without the page asking: 'escape', 'blur', or nothing (a sheet, full screen).
  function lost(reason) {
    if (playingGame()) return;
    if (reason === 'escape') {
      if (typeof houseChess !== 'undefined' && houseChess.isOpen()) return void houseChess.handleEscape();
      // Esc in the memory tunnel only frees the mouse; it comes back in the room the ride leads to.
      const ride = typeof galleryTransitionRiding === 'function' && galleryTransitionRiding();
      if (ride) {
        ride.then(() => { retriedAt = performance.now(); setTimeout(relock, 300); });
        return;
      }
      return void openHub();
    }
    if (reason === 'blur') { if (want && !surface()) openHub(); return; }
    // Retry once; a second loss within two seconds waits for the next focus instead of looping.
    if (!want || performance.now() - retriedAt < 2000) return;
    retriedAt = performance.now();
    setTimeout(relock, 300);
  }
  const isSafari = () => typeof navigator !== 'undefined' && /safari/i.test(navigator.userAgent || '')
    && !/chrome|crios|android|edg|firefox/i.test(navigator.userAgent || '');
  function relock() {
    if (want && !hubOpen && !held && !locked() && !look()?.blocked() && look()?.native?.()) lock();
  }
  // The window lost focus (and not to a screen or game of our own).
  function blur() {
    holdReset();
    if (want && !surface() && !playingGame()) openHub();
  }

  // ------------------------------------------------------------ hub
  const roomName = () => (typeof currentRoomName === 'function' && currentRoomName()) || scene || '游戏室';
  const albumRoom = () => typeof inRoom === 'function' && inRoom();
  function dayPart(h) {
    return h < 5 ? '深夜' : h < 11 ? '早晨' : h < 13 ? '中午' : h < 17 ? '下午' : h < 19 ? '傍晚' : '夜里';
  }
  // The wall screen left playing in one of the rooms, with what can be done to it.
  function onScreenNow() {
    const click = id => byId(id)?.click();
    const visit = async (room, run) => {
      enterSurface(async () => { if (scene !== room) await travel(room); run(); });
    };
    if (typeof houseCinema !== 'undefined' && houseCinema.isWallProjecting?.()) {
      const play = byId('cinemaDockPlay');
      return { title: '影院', play: play && !play.hidden && !houseCinema.isHeld?.() ? () => click('cinemaDockPlay') : null,
        back: () => visit('影院', () => houseCinema.open('screen')), stop: () => houseCinema.stopWallProjection() };
    }
    if (typeof houseStereo !== 'undefined' && houseStereo.isWallParked?.()) {
      return { title: '大厅音乐屏', play: null, back: () => visit('大厅', () => houseStereo.openMusicScreen()), stop: () => houseStereo.closeWall() };
    }
    if (typeof houseWebRoom !== 'undefined' && houseWebRoom.isWallParked?.()) {
      return { title: '网络房', play: null, back: () => visit('网络房', () => houseWebRoom.open('screen')), stop: () => houseWebRoom.close() };
    }
    return null;
  }
  // Leave the hub for something that takes the screen; immersion returns when it closes.
  function enterSurface(open) {
    want = mouse;
    closeHub();
    wasBlocked = true;
    return open();
  }
  // Browser-only whole-page fullscreen (hides Safari/Chrome title & tab bars). Native apps use OS fullscreen.
  const houseFullscreen = (() => {
    const el = () => doc()?.documentElement || null;
    const isNative = () => !!(typeof window !== 'undefined' && window.houseDesktop?.native);
    const supported = () => {
      if (isNative()) return false;
      const root = el();
      return !!(root && (typeof root.requestFullscreen === 'function' || typeof root.webkitRequestFullscreen === 'function'));
    };
    const active = () => {
      const d = doc();
      return !!(d && (d.fullscreenElement || d.webkitFullscreenElement));
    };
    function enterFs() {
      const root = el();
      if (!root || !supported()) return false;
      try {
        const fn = root.requestFullscreen || root.webkitRequestFullscreen;
        const p = fn.call(root);
        if (p && typeof p.catch === 'function') p.catch(() => {});
        return true;
      } catch { return false; }
    }
    function exitFs() {
      const d = doc();
      if (!d || !active()) return false;
      try {
        const fn = d.exitFullscreen || d.webkitExitFullscreen;
        const p = fn?.call(d);
        if (p && typeof p.catch === 'function') p.catch(() => {});
        return true;
      } catch { return false; }
    }
    function toggle() { return active() ? exitFs() : enterFs(); }
    return Object.freeze({ supported, active, enter: enterFs, exit: exitFs, toggle });
  })();

  const hubActions = {
    resume: () => enter(),
    map: () => enterSurface(() => houseMap()),
    online: () => enterSurface(() => window.houseNet?.openPanel?.(true)),
    view: () => { toggleView(); renderHub(); },
    fullscreen: () => { houseFullscreen.toggle(); renderHub(); },
    dot: () => { window.houseCenterDot?.set(!window.houseCenterDot.isOn()); renderHub(); },
    saves: () => { closeHub(); want = false; showMenu(); },
    hall: () => {
      if (albumRoom()) return enterSurface(() => galleryEscape());
      if (scene !== '大厅') return enterSurface(() => travel('大厅'));
    },
    sound: () => { soundOpen = !soundOpen; renderHub(); },
    music: () => { toggleMusic(); renderHub(); },
    gameSound: () => { window.houseGameSound?.setOff(!window.houseGameSound.isOff()); renderHub(); },
    ambient: () => { window.houseAmbient?.setOff(!window.houseAmbient.isOff()); renderHub(); },
    radio: () => { window.houseNet?.toggleRadio?.(); renderHub(); },
    radioFilter: () => { window.houseNet?.toggleRadioFilter?.(); renderHub(); },
    // ✨ 奇幻圣诞: one switch for the holiday (holiday-christmas.js) and the wizardry (hogwarts-magic.js).
    // After Christmas, drop the houseChristmas half: the two know nothing of each other.
    xmas: () => {
      const next = !festiveOn();
      window.houseChristmas?.setEnabled(next);
      window.houseWizardry?.setEnabled(next);
      renderHub();
    },
    santa: () => {
      enter();
      const guest = window.houseChristmas.maySummon?.() === false;
      if (guest) { window.houseChristmas.summonSanta(); return; }        // says why on its own
      const came = window.houseChristmas.summonSanta(), outside = scene === '大厅' && kid.z > 21.5;
      const text = !came ? '🎅 圣诞老人已经在路上了' : outside ? '🎅 听，铃铛声！抬头看看天空' : '🎅 圣诞老人正飞过小镇，快到门外看看！';
      houseAlerts.push({ id: 'xmas', text, ttl: 5000 });
    },
    bag: () => enterSurface(() => window.houseChristmas.openBag?.()),
    xmasReset: () => { window.houseChristmas.resetSeasonExperience?.(); renderHub(); },
  };
  // What the master switch says: the holiday's own state, or the wizardry's once the holiday file is gone.
  const festiveOn = () => !!(window.houseChristmas || window.houseWizardry)?.isEnabled();
  // At startup a house whose Christmas is off starts without the wizardry too, unless the player chose it.
  function syncFestive() {
    const X = window.houseChristmas, W = window.houseWizardry;
    if (!X || !W || X.isEnabled() || !W.isEnabled()) return;
    let chosen = null;
    try { chosen = localStorage.getItem(W.KEY); } catch { /* nothing remembered */ }
    if (chosen === null) W.setEnabled(false);
  }
  // Everything the card shows, so it is rebuilt only when something changes.
  function hubModel() {
    const knocks = window.houseNet?.pendingKnocks?.() || [], online = window.houseNet?.onlineCount?.() || 0;
    const d = new Date(), pad = n => String(n).padStart(2, '0');
    const where = albumRoom() ? '返回相册走廊' : '回到中央大厅';
    return {
      header: `${roomName()} · ${dayPart(d.getHours())} ${pad(d.getHours())}:${pad(d.getMinutes())}`,
      knocks: knocks.map(k => [k.id, k.name]),
      online, person: typeof firstPerson !== 'undefined' && firstPerson ? '第一人称' : '第三人称',
      where, atHall: !albumRoom() && scene === '大厅',
      music: typeof musicOn === 'undefined' ? true : !!musicOn, game: !window.houseGameSound?.isOff(), soundOpen,
      ambient: window.houseAmbient ? !window.houseAmbient.isOff() : null,
      fs: houseFullscreen.supported() ? houseFullscreen.active() : null,
      dot: window.houseCenterDot ? !!window.houseCenterDot.isOn() : null, cinema: scene === '影院',
      voice: window.houseNet?.isOnline?.()
        ? { radio: !!window.houseNet.radioOn?.(), filter: window.houseSpatialVoice?.radioFilter?.() !== false } : null,
      festive: window.houseChristmas || window.houseWizardry ? festiveOn() : null,
      xmas: window.houseChristmas ? { on: window.houseChristmas.isEnabled(),
        hat: window.houseChristmas.OUTFITS[window.houseChristmas.currentOutfit() - 1]?.short || '',
        found: window.houseChristmas.unlockedSets?.().length || 0, fresh: !!window.houseChristmas.isFresh?.() } : null,
    };
  }
  function renderHub(focusResume) {
    const card = byId('houseHubCard'), hub = byId('houseHub');
    if (!hubOpen || !card || !hub) return;
    const m = hubModel(), playingWall = onScreenNow();
    const sig = JSON.stringify([m, playingWall?.title, !!playingWall?.play]);
    hub.hidden = false;
    doc().body?.classList.add('hub-open');
    if (sig === cardSig && !focusResume) return;
    cardSig = sig;
    const focused = focusResume ? 'resume' : doc().activeElement?.dataset?.act;
    card.replaceChildren();
    const make = (tag, parent, cls, text) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      parent.appendChild(node);
      return node;
    };
    let resumeButton = null, again = null;
    const button = (parent, name, label, note, run, cls = '') => {
      const b = make('button', parent, cls);
      b.type = 'button';
      b.dataset.act = name;
      make('span', b, 'hub-label', label);
      if (note) make(/^([A-Z]|Esc|Tab)$/.test(note) ? 'kbd' : 'span', b, 'hub-note', note);
      b.addEventListener('click', run);
      if (name === 'resume') resumeButton = b;
      if (name === focused) again = b;
      return b;
    };
    const head = make('div', card, 'hub-head');
    make('h2', head, '', '我的小屋');
    make('span', head, 'hub-where', m.header);
    button(card, 'resume', '继续漫游', 'Esc', hubActions.resume, 'hub-primary');
    for (const [id, name] of m.knocks) {
      const row = make('div', card, 'hub-row hub-knock');
      make('span', row, 'hub-label', `🔔 ${name} 正在敲门`);
      button(row, 'admit:' + id, '开门', '', () => { window.houseNet.answerKnock(id, 'admit'); renderHub(); });
      button(row, 'deny:' + id, '拒绝', '', () => { window.houseNet.answerKnock(id, 'deny'); renderHub(); });
    }
    if (playingWall) {
      const row = make('div', card, 'hub-row hub-playing');
      make('span', row, 'hub-label', '正在放映 · ' + playingWall.title);
      if (playingWall.play) button(row, 'play', '播放/暂停', '', () => { playingWall.play(); renderHub(); });
      button(row, 'back', '回到屏幕', '', playingWall.back);
      button(row, 'stop', '停止', '', () => { playingWall.stop(); renderHub(); });
    } else if (scene === '影院' && typeof houseCinema !== 'undefined') {
      const row = make('div', card, 'hub-row hub-playing');
      make('span', row, 'hub-label', '影院 · 未放映');
      button(row, 'pick', '选片', '', () => enterSurface(() => houseCinema.open('screen')));
    }
    const grid = make('div', card, 'hub-grid');
    button(grid, 'map', '小镇地图', 'M', hubActions.map);
    const online = button(grid, 'online', '联机与好友', m.knocks.length ? `敲门 ${m.knocks.length}` : m.online ? `● ${m.online}` : '', hubActions.online);
    make('kbd', online, '', 'O');
    if (m.knocks.length) online.className = 'hub-badge';
    button(grid, 'view', m.person, 'V', hubActions.view);
    button(grid, 'saves', '存档与备份', '', hubActions.saves);
    button(grid, 'hall', m.where, '', hubActions.hall).disabled = m.atHall;
    button(grid, 'sound', '声音', m.soundOpen ? '▾' : '▸', hubActions.sound).setAttribute('aria-expanded', String(m.soundOpen));
    if (m.fs !== null) {
      const fb = button(grid, 'fullscreen', m.fs ? '退出全屏' : '全屏游玩', 'F11', hubActions.fullscreen);
      fb.setAttribute('aria-pressed', String(m.fs));
    }
    if (m.dot !== null) {
      const d = button(grid, 'dot', `中心绿点：${m.dot ? '开' : '关'}`, '', hubActions.dot);
      d.setAttribute('role', 'switch');
      d.setAttribute('aria-checked', String(m.dot));
    }
    if (m.soundOpen) {
      const row = make('div', card, 'hub-grid');
      for (const [name, label, on] of [['music', '相册音乐', m.music], ['gameSound', '游戏音效', m.game]]) {
        const b = button(row, name, label, on ? '开' : '关', hubActions[name]);
        b.setAttribute('role', 'switch');
        b.setAttribute('aria-checked', String(on));
      }
      if (m.ambient !== null) {
        const amb = button(row, 'ambient', `🔥 环境声景：${m.ambient ? '开' : '关'}`, '', hubActions.ambient);
        amb.setAttribute('role', 'switch');
        amb.setAttribute('aria-checked', String(m.ambient));
      }
      if (m.voice) {
        const voice = make('div', card, 'hub-grid');
        button(voice, 'radio', '语音模式', m.voice.radio ? '📻对讲机' : '3D空间', hubActions.radio);
        button(voice, 'radioFilter', '对讲电台滤镜', m.voice.filter ? '开' : '原声', hubActions.radioFilter);
      }
    }
    if (m.festive !== null) {
      const row = make('div', card, 'hub-grid hub-xmas');
      const b = button(row, 'xmas', '✨ 奇幻圣诞', m.festive ? '开' : '关', hubActions.xmas);
      b.setAttribute('role', 'switch');
      b.setAttribute('aria-checked', String(m.festive));
      if (m.xmas?.on) {
        button(row, 'santa', '🎅 呼唤圣诞老人', '', hubActions.santa);
        button(row, 'bag', '🎒 背包换装', 'Tab', hubActions.bag);
        // For the host who tried everything the evening before the party.
        button(row, 'xmasReset', '🔄 重置圣诞惊喜', m.xmas.fresh ? '✓ 全新' : '', hubActions.xmasReset);
        // Only a badge: the sets come out of Santa's gifts and from friends, never from a menu.
        const badge = make('div', row, 'hub-xmas-hat' + (m.xmas.hat ? ' on' : ''));
        make('span', badge, '', m.xmas.hat ? `穿着 ${m.xmas.hat}` : `圣诞套装 · 已收集 ${m.xmas.found}/4`);
        make('span', badge, 'hub-xmas-note', m.xmas.hat ? 'G 扔出圣诞套装 · E 捡起互换' : m.xmas.found ? 'Tab 打开背包换上' : '未获得（唤圣诞老人拆礼盒）');
      }
    }
    make('p', card, 'hub-legend', 'WASD 走动 · 空格 跳 · C 蹲 · X 趴 · F 出拳 · E 交互 · M 地图 · O 联机 · Y 聊天 · T 说话 · R 对讲' + (m.xmas?.on ? ' · Tab 背包' : '') + (m.xmas?.hat ? ' · G 扔套装' : '') + (m.cinema ? ' · 影院里 X 正对银幕' : '') + ' · 按住 Alt / ⌘ 临时用鼠标');
    (again || resumeButton)?.focus?.();
  }
  // Arrows and Tab move, Enter and Space press, M / O / V are direct. Esc is room.js's (its step 6).
  function hubKey(e) {
    if (e.code === 'Escape' || e.metaKey || e.ctrlKey) return;
    e.stopImmediatePropagation?.();
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') return;
    e.preventDefault();
    if (e.repeat && (e.code === 'KeyM' || e.code === 'KeyO' || e.code === 'KeyV')) return;
    if (e.code === 'KeyM') return hubActions.map();
    if (e.code === 'KeyO') return hubActions.online();
    if (e.code === 'KeyV') return hubActions.view();
    const step = e.code === 'ArrowDown' || e.code === 'ArrowRight' || e.code === 'Tab' && !e.shiftKey ? 1
      : e.code === 'ArrowUp' || e.code === 'ArrowLeft' || e.code === 'Tab' ? -1 : 0;
    if (!step) return;
    const buttons = [...(byId('houseHubCard')?.querySelectorAll('button') || [])].filter(b => !b.disabled);
    const at = buttons.indexOf(doc().activeElement);
    buttons[at < 0 ? 0 : (at + step + buttons.length) % buttons.length]?.focus();
  }

  // ------------------------------------------------------------ arrows: the wall-screen remote
  // Arrows never walk. In a room with a screen or book left on the wall they drive it instead.
  function wallKey(e) {
    if (!/^Arrow(Left|Right|Up|Down)$/.test(e.code) || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
    if (menuOpen || hubOpen || playingGame() || switching || desk.open || shown >= 0 || houseAlerts.typing(e.target)) return false;
    if (typeof inRoom === 'function' && inRoom()) return false;
    if (typeof housePiano !== 'undefined' && housePiano.isOpen()) return false;
    if (typeof houseChess !== 'undefined' && houseChess.isOpen()) return false;
    if (doc()?.querySelector?.('dialog[open]')) return false;
    for (const id of ['mpPanel', 'mpKnock']) if (byId(id)?.hidden === false) return false;
    const owner = scene === '影院' ? typeof houseCinema !== 'undefined' && houseCinema
      : scene === '网络房' ? typeof houseWebRoom !== 'undefined' && houseWebRoom
      : scene === '大厅' ? typeof houseStereo !== 'undefined' && houseStereo
      : scene === '日记室' ? typeof houseStudy !== 'undefined' && houseStudy : null;
    if (!owner || !owner.wallKey?.(e.code)) return false;
    e.preventDefault();
    e.stopImmediatePropagation?.();
    return true;
  }

  // ------------------------------------------------------------ Tab: the wardrobe bag (holiday-christmas.js)
  // Only while strolling. In a game Tab is the game's (the scoreboard in CS): never touched here.
  function bagTab(e) {
    if (e.code !== 'Tab' || e.defaultPrevented || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return false;
    if (playingGame() || menuOpen || hubOpen || switching || desk.open || shown >= 0 || surface() || houseAlerts.typing(e.target)) return false;
    if (typeof mediaRooms !== 'undefined' && mediaRooms.overlayOpen()) return false;
    if (typeof housePiano !== 'undefined' && housePiano.isOpen()) return false;
    if (typeof houseStudy !== 'undefined' && houseStudy.isOpen()) return false;
    if (typeof houseChess !== 'undefined' && houseChess.isOpen()) return false;
    const X = window.houseChristmas;
    if (!X?.openBag || !X.isEnabled()) return false;
    e.preventDefault();
    e.stopImmediatePropagation?.();
    if (e.repeat || !X.openBag()) return true;
    want = mouse;                                         // closing it goes straight back to mouse-look
    wasBlocked = true;
    if (typeof clearKeys === 'function') clearKeys();
    look()?.unlock();
    return true;
  }

  // ------------------------------------------------------------ prompt
  function paintPrompt() {
    const el = byId('usePrompt');
    if (!el) return;
    const act = locked() ? houseInteract.current() : null;
    // A browser only locks on a click or key press: say so while one is owed.
    const atChess = typeof houseChess !== 'undefined' && houseChess.isOpen();
    const owed = !act && !atChess && want && !held && mouse && !switching && !hubOpen && !locked() && !look()?.native() && look() && !look().blocked();
    const id = act ? act.id : owed ? 'resume-hint' : null;
    if (id === promptId) return;
    promptId = id;
    byId('lookDot')?.classList.toggle('aim', !!act);
    el.classList.toggle('show', !!id);
    if (!id) return;                                      // the old text stays while it fades out
    el.replaceChildren();
    if (act) {
      const cap = document.createElement('kbd');
      cap.textContent = act.key;
      el.appendChild(cap);
    }
    const verb = document.createElement('span');
    verb.textContent = act ? act.verb : '点击画面继续';
    el.appendChild(verb);
  }

  // ------------------------------------------------------------ first-time interactive guide
  // Only shown to brand-new players (zero prior house-* keys in localStorage). Returning players
  // are silently marked done and never bothered. All text via textContent.
  const houseOnboard = (() => {
    const KEY = 'house-onboard-v1';
    const STEPS = Object.freeze([
      { id: 'move', keys: '点击画面 / WASD', text: '转视角走动（V 切视角）', match: c => /^Key[WASDV]$/.test(c) },
      { id: 'use',  keys: 'E',           text: '走近门或物件互动（空格跳 · C 蹲）', match: c => c === 'KeyE' },
      // Ticked by walking there (syncVisibility), not by a key.
      { id: 'town', keys: '走出南面玻璃门', text: '探索圣诞雪镇、5 大游戏与圣诞老人空投（Tab 背包 · G 扔套装）', match: () => false },
      { id: 'map',  keys: 'O / M',       text: '联机加房间 · 看小镇地图（按住 T 说话 · R 对讲 · Y 打字）', match: c => c === 'KeyM' || c === 'KeyO' },
      { id: 'hub',  keys: 'Esc',         text: '随时打开总控菜单与声音设置', match: c => c === 'Escape' },
    ]);
    let status = null, card = null, rows = null;
    const doneSteps = new Set();
    const read = () => {
      try {
        if (typeof localStorage === 'undefined') return 'done';
        const v = localStorage.getItem(KEY);
        if (v === 'done') return 'done';
        // Any existing house-* footprint means a returning player: silently skip forever.
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k !== KEY && /^house-/.test(k)) { localStorage.setItem(KEY, 'done'); return 'done'; }
        }
        return 'new';
      } catch { return 'done'; }
    };
    const markDone = (celebrate = false) => {
      status = 'done';
      try { localStorage.setItem(KEY, 'done'); } catch {}
      if (card) { card.remove(); card = null; rows = null; }
      if (celebrate) houseAlerts.push({ id: 'onboard-done', text: '✨ 上手完成！欢迎来到我的小屋', ms: 3200 });
    };
    const isActive = () => {
      if (status === null) status = read();
      return status === 'active';
    };
    function ensureCard() {
      const d = doc();
      if (!d?.body || card) return;
      const root = d.createElement('aside');
      root.id = 'houseOnboard';
      root.setAttribute('role', 'region');
      root.setAttribute('aria-label', '新手交互引导');
      const head = d.createElement('div');
      head.className = 'ob-head';
      const title = d.createElement('strong');
      title.textContent = '✨ 初次来到我的小屋';
      const skipBtn = d.createElement('button');
      skipBtn.type = 'button';
      skipBtn.className = 'ob-skip';
      skipBtn.textContent = '跳过';
      skipBtn.addEventListener('click', () => markDone(false));
      head.appendChild(title);
      head.appendChild(skipBtn);
      root.appendChild(head);
      const list = d.createElement('ul');
      list.className = 'ob-list';
      rows = new Map();
      for (const s of STEPS) {
        const li = d.createElement('li');
        li.className = 'ob-step';
        const mark = d.createElement('span');
        mark.className = 'ob-mark';
        mark.textContent = '○';
        const kbd = d.createElement('kbd');
        kbd.textContent = s.keys;
        const txt = d.createElement('span');
        txt.textContent = s.text;
        li.appendChild(mark);
        li.appendChild(kbd);
        li.appendChild(txt);
        list.appendChild(li);
        rows.set(s.id, { li, mark });
      }
      root.appendChild(list);
      d.body.appendChild(root);
      card = root;
    }
    function syncVisibility() {
      if (status === null) status = read();
      if (status === 'done') return;
      const playing = playingGame();
      const hide = (typeof menuOpen !== 'undefined' && menuOpen) || playing || (typeof shown !== 'undefined' && shown >= 0)
        || byId('mpPanel')?.hidden === false || !!window.houseChristmas?.isBagOpen?.();
      if (status === 'new') {
        if (hide) return;
        status = 'active';
        ensureCard();
      }
      if (card) card.hidden = hide;
      if (status === 'active' && !hide && typeof kid !== 'undefined' && kid.z > 22 && complete('town')) finish();
    }
    function complete(id) {
      if (doneSteps.has(id)) return false;
      doneSteps.add(id);
      const row = rows?.get(id);
      if (row) { row.li.classList.add('is-done'); row.mark.textContent = '✓'; }
      return true;
    }
    function finish() {
      if (doneSteps.size < STEPS.length) return;
      if (typeof setTimeout === 'function') setTimeout(() => { if (status === 'active') markDone(true); }, 650);
      else markDone(true);
    }
    function onKey(e) {
      if (!isActive() || e.repeat || e.metaKey || e.ctrlKey || e.altKey || houseAlerts.typing(e.target)) return;
      let hit = false;
      for (const s of STEPS) if (s.match(e.code) && complete(s.id)) hit = true;
      if (hit) finish();
    }
    function reset() {
      doneSteps.clear();
      if (card) { card.remove(); card = null; rows = null; }
      try { localStorage.removeItem(KEY); } catch {}
      status = 'new';
    }
    return Object.freeze({
      active: isActive,
      skip: () => markDone(false),
      reset,
      tick: syncVisibility,
      onKey,
      state: () => ({ status: status ?? read(), completed: [...doneSteps], total: STEPS.length }),
    });
  })();

  function tick() {
    if (menuOpen) { want = false; closeHub(); }
    if (menuOpen || playingGame()) window.houseChristmas?.closeBag?.();
    if (locked()) want = true;                            // a click on the floor counts too
    const blocked = !!look()?.blocked();
    // Native desktop shells re-lock instantly; browsers wait for a clean click instead of
    // triggering Safari's ghost-locked cursor banner right after closing a game iframe.
    if (held && (menuOpen || playingGame())) holdReset();
    if (want && wasBlocked && !blocked && !held && look()?.native?.()) lock();
    if (!held || blocked) wasBlocked = blocked;            // a dialog closed during a hold still owes the lock
    const hud = mouse && !menuOpen && !!look()?.lockable();   // the save menu keeps its corner buttons
    if (String(hud) !== hudSig) { hudSig = String(hud); doc()?.body?.classList.toggle('has-mouse', hud); }
    doc()?.body?.classList.toggle('cinema-seated',
      typeof scene !== 'undefined' && scene === '影院' && !!(typeof kid !== 'undefined' && kid?.seated) && !menuOpen && !hubOpen);
    if (hubOpen) renderHub();
    const fsBtn = byId('houseFsBtn');
    if (fsBtn) {
      const showFs = houseFullscreen.supported() && !houseFullscreen.active() && !locked() && !hubOpen && !playingGame();
      if (fsBtn.hidden === showFs) fsBtn.hidden = !showFs;
    }
    houseAlerts.tick();
    houseOnboard.tick();
    paintPrompt();
  }

  if (typeof window !== 'undefined' && window.addEventListener) {
    // Capture: the hub and the pills answer before the room, the piano or a wall screen.
    window.addEventListener('keydown', e => {
      if (holdKey(e.code)) {
        // Swallowed, so that a browser on Windows does not jump to its menu when Alt comes up again.
        if (holdDown(e.code)) e.preventDefault();
        return;
      }
      holdOther(e.code);
      houseOnboard.onKey(e);
      if (e.code === 'F11' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !houseAlerts.typing(e.target) && houseFullscreen.supported()) {
        e.preventDefault();
        houseFullscreen.toggle();
        return;
      }
      if (hubOpen) return hubKey(e);
      if (!playingGame() && window.houseChristmas?.bagKey?.(e)) return;
      if (bagTab(e)) return;
      if (houseAlerts.key(e)) return;
      if (wallKey(e)) return;
      // R: spatial voice <-> walkie-talkie.
      if (e.code === 'KeyR' && !e.defaultPrevented && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
        && locked() && !playingGame() && !houseAlerts.typing(e.target)) {
        if (window.houseNet?.toggleRadio?.()) { e.preventDefault(); e.stopImmediatePropagation?.(); }
        return;
      }
      // In non-Safari browsers the next movement key takes the lock that Esc could not.
      // Safari hides the cursor with a double-Esc banner on keydown locks, so it waits for a click.
      if (!isSafari() && want && !held && !e.repeat && !locked() && /^Key[WASD]$/.test(e.code) && !e.metaKey && !e.ctrlKey && !look()?.blocked()) lock();
    }, true);
    window.addEventListener('keyup', e => { if (holdUp(e.code)) e.preventDefault(); }, true);
    window.addEventListener('blur', blur);
    window.addEventListener('focus', relock);
    window.addEventListener('pointerdown', e => {
      if (e.pointerType) { mouse = e.pointerType === 'mouse'; }
    }, true);
    const fsBtn = byId('houseFsBtn');
    if (fsBtn && fsBtn.addEventListener) {
      fsBtn.addEventListener('click', e => { e.stopPropagation(); houseFullscreen.toggle(); });
    }
    const syncFs = () => { if (hubOpen) renderHub(); };
    doc()?.addEventListener?.('fullscreenchange', syncFs);
    doc()?.addEventListener?.('webkitfullscreenchange', syncFs);
    syncFestive();
    // net.js finishes its own start before this script runs.
    window.houseNet?.onNotice?.(houseAlerts.onNotice);
    if (typeof requestAnimationFrame === 'function') {
      const frame = () => { tick(); requestAnimationFrame(frame); };
      requestAnimationFrame(frame);
    }
  }

  // holdDown / holdUp / holdChord: the desktop shells report the keys too (a menu shortcut never reaches the page).
  return Object.freeze({ enter, openHub, closeHub, resume: enter, lost, relock, tick, state,
    holdDown, holdUp, holdChord: () => { if (held) holdSpoilt = true; }, get holding() { return !!held; },
    immersed: locked, get hubOpen() { return hubOpen; }, get want() { return want; }, onboard: houseOnboard, fullscreen: houseFullscreen });
})();
if (typeof window !== 'undefined') Object.assign(window, { houseInteract, houseAlerts, houseImmersion, houseOnboard: houseImmersion.onboard, houseFullscreen: houseImmersion.fullscreen });
