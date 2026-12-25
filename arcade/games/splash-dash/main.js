/* The show itself: joins the race controller, the 3D park, the sound and the HUD, and reads the
   keyboard, mouse and touch. The HUD is only written when something changes, and nothing in the frame
   loop asks the page for layout. */
(() => {
  'use strict';
  const Courses = globalThis.DashCourse, P = globalThis.DashPhysics, N = globalThis.DashNet, A = globalThis.DashAudio;
  let C = Courses;                     // the track on show: the host's choice
  const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const EMBEDDED = window.parent !== window;
  const LOOK_KEY = 'arcade.splash-dash.look.v1';
  const HAT_NAMES = { cap: '鸭舌帽', duck: '小黄鸭', snorkel: '潜水镜', shark: '鲨鱼帽', melon: '西瓜帽', shower: '浴帽' };
  const TEAM_NAMES = { boys: '男生队', girls: '女生队', none: '自由' };
  const EMOTE_TEXT = { wave: '👋', laugh: '😂', cheer: '🎉', cry: '😭', heart: '❤️', go: '冲！' };
  const MEDALS = { gold: '🥇 金牌', silver: '🥈 银牌', bronze: '🥉 铜牌', finisher: '🏁 完赛' };

  const post = data => { if (EMBEDDED) window.parent.postMessage(data, '*'); };
  const safe = fn => { try { return fn(); } catch { return null; } };
  const storage = safe(() => (typeof localStorage === 'undefined' ? null : localStorage));
  const saved = safe(() => JSON.parse(storage?.getItem(LOOK_KEY))) || {};

  let stage = null, racers3d = null, fx = null, onEvent = () => {};
  const net = N.create({ post, storage, hat: saved.hat, team: saved.team, onEvent: (name, data) => onEvent(name, data) });
  const canvas = document.getElementById('view');
  stage = safe(() => globalThis.DashScene.create(canvas, { reducedMotion: !!media?.matches }));

  // Without WebGL there is nothing to play, but the house must still lift its doorway light.
  if (!stage) {
    const note = document.getElementById('nogl');
    if (note) note.hidden = false;
    window.addEventListener?.('message', e => {
      if (e.source !== window.parent || !EMBEDDED || !e.data) return;
      net.receive(e.data);
    });
    window.addEventListener?.('keydown', e => { if (e.code === 'Escape') net.exit(); });
    net.ready();
    return;
  }
  racers3d = globalThis.DashRacers.create(stage.THREE, stage.scene);
  fx = globalThis.DashFx.create(stage.THREE, stage.scene);

  // ------------------------------------------------------------ HUD
  const hud = document.getElementById('hud');
  function node(parent, tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    parent.appendChild(el);
    return el;
  }
  function button(parent, className, text, action) {
    const el = node(parent, 'button', className, text);
    el.type = 'button';
    el.addEventListener('click', () => { el.blur(); A.unlock(); action(); });
    return el;
  }
  // Write only what changed.
  const text = (el, value) => { if (el.textContent !== value) el.textContent = value; };
  const show = (el, on) => { if (el.hidden === on) el.hidden = !on; };

  const top = node(hud, 'div', 'topbar');
  const leaveButton = button(top, 'pill', '← 回小镇 · Esc', () => leave());
  const muteButton = button(top, 'pill icon', '', () => toggleMute());
  muteButton.appendChild(document.getElementById('speaker'));
  node(muteButton, 'span', '', 'M');

  const lobby = node(hud, 'div', 'panel lobby');
  node(lobby, 'h1', '', '男生女生向前冲');
  const modeLine = node(lobby, 'p', 'sub');
  const outdatedLine = node(lobby, 'p', 'outdated', '请更新小屋：房主选了这里还没有的赛道');
  const cardRow = node(lobby, 'div', 'tracks');
  const cards = Courses.ids.map(id => {
    const course = Courses.get(id);
    const el = button(cardRow, 'card', '', () => { net.setTrack(id); refreshLobby(); });
    node(el, 'span', 'preview ' + course.theme, course.badge);
    node(el, 'strong', '', course.name);
    node(el, 'span', 'tier', course.tier);
    return { id, el, course, best: node(el, 'span', 'best') };
  });
  const roster = node(lobby, 'div', 'roster');
  node(lobby, 'div', 'label', '头顶装备');
  const hatRow = node(lobby, 'div', 'row');
  const hatButtons = N.HATS.map(hat => [hat, button(hatRow, 'pill', HAT_NAMES[hat], () => setLook({ hat }))]);
  node(lobby, 'div', 'label', '队伍肩带');
  const teamRow = node(lobby, 'div', 'row');
  const teamButtons = N.TEAMS.map(team => [team, button(teamRow, 'pill ' + team, TEAM_NAMES[team], () => setLook({ team }))]);
  const startRow = node(lobby, 'div', 'row');
  const fillButton = button(startRow, 'pill', '', () => { net.setFillAi(!net.view().fillAi); refreshLobby(); });
  const startButton = button(startRow, 'primary', '开跑！', () => net.start());
  const soloButton = button(startRow, 'pill', '单人出发', () => net.startSolo());
  const bestLine = node(lobby, 'p', 'sub');
  node(lobby, 'p', 'keys', 'WASD 移动 · Space 跳 · Shift 飞扑 · C 蹲/滑铲 · X 趴下 · 左键/F 出拳 · 拖动环顾 · T 聊天');

  const race = node(hud, 'div', 'race');
  const banner = node(race, 'div', 'banner');
  const bannerName = node(banner, 'strong');
  const bannerHint = node(banner, 'span');
  const progress = node(race, 'div', 'progress');
  const marks = [...C.STAGES.map(s => node(progress, 'i', 'mark', String(s.n))), node(progress, 'i', 'mark', '🔔')];
  const placeMarks = () => marks.forEach((el, i) => { el.style.left = i < C.STAGES.length ? (C.STAGES[i].z0 / C.FINISH.z * 100) + '%' : '100%'; });
  placeMarks();
  const dots = Array.from({ length: 6 }, () => node(progress, 'b', 'dot'));
  const clockRow = node(race, 'div', 'clock');
  const timer = node(clockRow, 'span', 'timer');
  const place = node(clockRow, 'span', 'place');
  const count = node(race, 'div', 'count');
  const toast = node(race, 'div', 'toast');
  const spectate = node(race, 'div', 'spectate');
  node(race, 'div', 'legend', 'WASD 移动 · Space 跳 · Shift 飞扑 · C 蹲/滑铲 · X 趴下 · 左键/F 出拳');

  const results = node(hud, 'div', 'panel results');
  const resultTitle = node(results, 'h1', '', '冲关结束');
  const teamLine = node(results, 'div', 'teams');
  const podium = node(results, 'div', 'podium');
  const table = node(results, 'div', 'table');
  const resultRow = node(results, 'div', 'row');
  const againButton = button(resultRow, 'primary', '再来一局', () => net.start());
  const lobbyButton = button(resultRow, 'pill', '返回大厅', () => net.toLobby());
  const resultSolo = button(resultRow, 'pill', '单人出发', () => net.startSolo());

  const chat = node(hud, 'div', 'chat');
  const feed = node(chat, 'div', 'feed');
  const emoteRow = node(chat, 'div', 'row emotes');
  for (const id of N.EMOTES) button(emoteRow, 'pill', EMOTE_TEXT[id], () => net.emote(id));
  const chatToggle = button(emoteRow, 'pill', '💬 T', () => openChat(chatBar.hidden));
  const chatBar = node(chat, 'div', 'chatbar');
  const chatInput = node(chatBar, 'input');
  chatInput.maxLength = 48;
  chatInput.placeholder = '说点什么… Enter 发送';
  chatInput.setAttribute('aria-label', '聊天内容');
  button(chatBar, 'pill', '发送', () => sendChat());
  chatBar.hidden = true;

  let swallowT = false;
  function openChat(on) {
    chatBar.hidden = !on;
    releaseAll();
    if (on) chatInput.focus();
    else { swallowT = false; chatInput.blur(); }
  }
  function sendChat() {
    if (!chatInput.value.trim()) { openChat(false); return; }
    if (net.chat(chatInput.value)) { chatInput.value = ''; openChat(false); }   // too soon: keep the text
  }
  chatInput.addEventListener('keydown', e => {
    e.stopPropagation();                                      // typing never moves the racer
    if (swallowT && e.code === 'KeyT') { e.preventDefault(); return; }
    if (e.isComposing || e.keyCode === 229) return;           // Enter is finishing an IME word
    if (e.key === 'Enter') { e.preventDefault(); sendChat(); }
    else if (e.key === 'Escape') { e.preventDefault(); openChat(false); }
  });
  function say(line) {
    const el = node(feed, 'div', 'line', line);
    while (feed.childElementCount > 4) feed.firstElementChild.remove();
    setTimeout(() => el.remove(), 9000);
  }
  let toastOff = 0;
  function flash(line, seconds = 2) {
    text(toast, line);
    toast.hidden = false;
    clearTimeout(toastOff);
    toastOff = setTimeout(() => { toast.hidden = true; }, seconds * 1000);
  }
  toast.hidden = true;

  // ------------------------------------------------------------ lobby
  let selfName = '房主', selfShirt = '#e52521';
  function setLook(change) {
    net.setLook(change);
    const v = net.view();
    safe(() => storage?.setItem(LOOK_KEY, JSON.stringify({ hat: v.hat, team: v.team })));
    refreshLobby();
  }
  // Follow the race controller's choice of track: the park and the course bar are rebuilt.
  function syncTrack(id) {
    if (id === C.id) return;
    C = Courses.get(id);
    stage.setTrack(C);
    fx.update(10);
    placeMarks();
  }
  // Who stands on the start deck while we wait (this player first).
  let lineup = [];
  function refreshLobby() {
    const v = net.view();
    syncTrack(v.track);
    show(outdatedLine, v.outdated);
    for (const { id, el, course, best } of cards) {
      const ms = v.pbs[id];
      el.classList.toggle('on', v.track === id && !v.outdated);
      el.setAttribute('aria-pressed', String(v.track === id));
      el.disabled = v.mode === 'guest';
      text(best, ms ? `${MEDALS[P.medal(ms / 1000, course.medals)].split(' ')[0]} ${clockText(ms / 1000)}` : '暂无纪录');
    }
    const mine = v.racers.find(r => r.me) || { slot: 0, name: selfName, shirt: selfShirt, hat: v.hat, team: v.team, me: true };
    lineup = [{ ...mine, hat: v.hat, team: v.team }, ...v.racers.filter(r => r !== mine && !r.me)].slice(0, 6);
    racers3d.setField(lineup);
    text(modeLine, v.hostGone ? '房主离开了，现在是单人模式' : v.mode === 'host' ? '你是房主 · 朋友进门就能一起冲'
      : v.mode === 'guest' ? '联机中 · 赛道由房主选，等房主开跑' : '单人冲关 · 1～6 人联机 + AI 补位');
    roster.replaceChildren(...lineup.map(r => {
      const chip = document.createElement('span');
      chip.className = 'chip ' + r.team;
      chip.textContent = r.name + (r.me ? '（你）' : r.ai ? ' · AI' : '');
      chip.style.borderColor = r.shirt;
      return chip;
    }));
    for (const [hat, el] of hatButtons) el.classList.toggle('on', v.hat === hat);
    for (const [team, el] of teamButtons) el.classList.toggle('on', v.team === team);
    text(fillButton, v.fillAi ? 'AI 补位：开' : 'AI 补位：关');
    fillButton.disabled = v.mode === 'guest';
    show(startButton, v.canStart);
    show(soloButton, v.mode === 'guest');
    text(bestLine, v.ghostBest ? `单人最佳 ${clockText(v.ghostBest / 1000)}（关掉 AI 补位可和幽灵赛跑）` : '关掉 AI 补位就是单人计时赛');
  }
  const clockText = seconds => {
    const t = Math.max(0, seconds), m = Math.floor(t / 60);
    return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`;
  };

  // ------------------------------------------------------------ results
  function showResults(data) {
    const by = new Map(data.racers.map(r => [r.slot, r]));
    const own = data.order.find(([slot]) => slot === net.view().mySlot);
    text(resultTitle, own?.[1] ? `${MEDALS[P.medal(own[1] / 1000, C.medals)]} · ${clockText(own[1] / 1000)}` : '冲关结束');
    const { boys, girls } = data.teams;
    text(teamLine, boys || girls ? `男生队 ${boys} 分  :  ${girls} 分 女生队 ${boys === girls ? '· 平局！' : boys > girls ? '· 男生胜！' : '· 女生胜！'}` : '自由赛');
    podium.replaceChildren();
    for (const rank of [1, 0, 2]) {
      const row = data.order[rank];
      if (!row) continue;
      const step = node(podium, 'div', 'step step' + (rank + 1));
      node(step, 'span', 'who', by.get(row[0])?.name || '玩家').style.color = '#fff';
      const block = node(step, 'div', 'block', String(rank + 1));
      block.style.borderTopColor = by.get(row[0])?.shirt || '#ffffff';
    }
    table.replaceChildren(...data.order.map(([slot, ms, falls], i) => {
      const r = by.get(slot), line = document.createElement('div');
      line.textContent = `${i + 1}. ${r?.name || '玩家'} · ${TEAM_NAMES[r?.team] || '自由'} · ${ms ? clockText(ms / 1000) : '未到终点'} · 落水 ${falls} 次`;
      return line;
    }));
    const v = net.view();
    show(againButton, v.canStart);
    show(lobbyButton, v.canStart);
    show(resultSolo, v.mode === 'guest');
  }

  // ------------------------------------------------------------ events from the race
  const list = [], preview = [];
  const at = slot => list.find(p => p.slot === slot);
  const near = p => { const s = net.self(); return !s || Math.hypot(p.x - s.x, p.z - s.z) < 10; };
  const celebrate = (x, y, z) => { fx.burst('confetti', x - 2.5, y + 3, z); fx.burst('confetti', x + 2.5, y + 3, z); };

  function racerEvent({ slot, name, self }) {
    const p = self ? net.self() : at(slot);
    if (!p) return;
    const heard = self || near(p);
    if (name === 'splash') {
      const y = C.WATER_Y + 0.1;
      stage.splash(p.x, p.z);
      fx.burst('splash', p.x, y, p.z);
      if (heard) A.play('water-splash');
      if (self) { A.cry(); stage.shake(0.35); }
    } else if (name === 'bonk') {
      fx.burst('stars', p.x, p.y + 1.6, p.z);
      if (heard) A.play('bonk');
      if (self) stage.shake(1);
    } else if (name === 'bounce') { if (heard) A.play('bounce'); }
    else if (name === 'punch') { if (heard) A.play('punch-whoosh'); }
    else if (name === 'jump' || name === 'rope') { if (self) A.play('jump'); }
    else if (name === 'dive' || name === 'skid') { fx.burst('wind', p.x, p.y, p.z); if (self) A.play('jump'); }
    else if (name === 'checkpoint') { if (self) { A.play('checkpoint'); flash('✓ 存档点'); } }
    else if (name === 'finish' && self) { A.play('victory-cheer'); celebrate(p.x, p.y, p.z); }
  }
  function worldEvent({ kind, id, t }) {
    if (kind === 'button') { A.play('punch-whoosh'); flash('🛑 拳套急停！', 1.4); }
    else if (kind === 'melon') {
      const m = C.KIND.melons, wave = Math.floor(id / 5) - 64, x = C.LANES[id % 5], z = m.z1 - m.speed * (t - wave * m.period);
      fx.burst('juice', x, C.rampY(z) + m.r + (C.clearance(x, z) < 1 ? 1.3 : 0), z);
      A.play('melon-smash');
    } else if (kind === 'bell') { ringBell(); celebrate(C.FINISH.x, C.FINISH.y, C.FINISH.z); }
  }
  let rang = 0;
  function ringBell() {
    stage.ringBell();
    if (performance.now() - rang < 600) return;
    rang = performance.now();
    A.play('bell-ding');
    stage.shake(0.6);
  }

  let watching = null, shownStage = -1, bannerUntil = 0;
  onEvent = (name, data) => {
    if (name === 'init') {
      A.setMuted(data.muted);
      showMuted(!!data.muted);
      const calm = !!(data.reducedMotion || media?.matches);
      stage.setReducedMotion(calm);
      document.body.classList.toggle('calm', calm);
      refreshLobby();
    } else if (name === 'lobby' || name === 'track') { if (net.view().phase === 'lobby') refreshLobby(); }
    else if (name === 'start') {
      syncTrack(net.view().track);
      racers3d.setField(data.racers);
      releaseAll();
      watching = null;
      shownStage = -1;
      stage.cut();
      A.play('ready-go');
    } else if (name === 'countdown') {
      text(count, data > 0 ? String(data) : 'GO!');
      count.animate?.([{ transform: 'translate(-50%,-50%) scale(2)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: 0.25 },
        { transform: 'translate(-50%,-50%) scale(.9)', opacity: data > 0 ? 0.9 : 0 }], { duration: 950, fill: 'forwards' });
      A.countdown(data);
    } else if (name === 'racer') racerEvent(data);
    else if (name === 'world') worldEvent(data);
    else if (name === 'finish') {
      ringBell();
      const r = net.view().racers.find(x => x.slot === data.slot);
      if (r) say(`🔔 ${r.name} 敲钟！${clockText(data.ms / 1000)}`);
    } else if (name === 'results') showResults(data);
    else if (name === 'emote') say(`${data.name}：${EMOTE_TEXT[data.id]}`);
    else if (name === 'chat') say(`${data.name}：${data.text}`);
    else if (name === 'left') say(`${data.name} 离开了`);
    else if (name === 'hostgone') { flash('房主离开了，继续单人冲', 3); refreshLobby(); }
  };

  // ------------------------------------------------------------ input
  const held = { up: false, down: false, left: false, right: false, jump: false, dive: false };
  const pending = { jump: false, dive: false, crouch: false, prone: false, punch: false };
  const sent = { crouch: false, prone: false, punch: false };
  const stick = { x: 0, y: 0 };
  const latency = { inputMs: 0, pressedAt: 0 };
  const pad = { mx: 0, mz: 0, jump: false, dive: false, crouch: false, prone: false, punch: false };
  function releaseAll() {
    for (const k of Object.keys(held)) held[k] = false;
    for (const k of Object.keys(pending)) pending[k] = false;
    stick.x = stick.y = 0;
    swallowT = false;
  }
  function press(name) {
    pending[name] = true;
    if (name in held) held[name] = true;
    latency.pressedAt = performance.now();
  }
  // Asked once per physics step. A tap lasts exactly one step, so it is never missed or doubled.
  function input() {
    // The camera looks down +z, so screen right is -x.
    pad.mx = (held.left ? 1 : 0) - (held.right ? 1 : 0) - stick.x;
    pad.mz = (held.up ? 1 : 0) - (held.down ? 1 : 0) - stick.y;
    for (const k of ['jump', 'dive']) { pad[k] = held[k] || pending[k]; pending[k] = false; }
    for (const k of ['crouch', 'prone', 'punch']) {
      pad[k] = pending[k] && !sent[k];
      sent[k] = pad[k];
      if (pad[k]) pending[k] = false;
    }
    if (latency.pressedAt) { latency.inputMs = Math.round(performance.now() - latency.pressedAt); latency.pressedAt = 0; }
    return pad;
  }

  const MOVE = { KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right' };
  const ACT = { Space: 'jump', ShiftLeft: 'dive', ShiftRight: 'dive', KeyC: 'crouch', KeyX: 'prone', KeyF: 'punch' };
  function showMuted(muted) {
    muteButton.classList.toggle('off', muted);
    muteButton.setAttribute('aria-pressed', String(muted));
    muteButton.setAttribute('aria-label', muted ? '已静音' : '声音开启');
  }
  function toggleMute() { showMuted(A.toggleMute()); }
  // The house asks "really leave?" first and answers with `exit_ok`; until then the race goes on.
  let sure = !EMBEDDED;
  function leave() {
    if (!sure) { releaseAll(); post({ v: 1, type: 'exit', game: 'splash-dash' }); return; }
    A.stopAll();
    net.exit();
  }
  window.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target === chatInput) return;
    if (MOVE[e.code]) { e.preventDefault(); held[MOVE[e.code]] = true; return; }
    if (ACT[e.code]) { e.preventDefault(); if (!e.repeat) press(ACT[e.code]); return; }
    if (e.repeat) return;
    if (e.code === 'KeyT') { e.preventDefault(); openChat(true); swallowT = true; }
    else if (e.code === 'KeyM') toggleMute();
    else if (e.code === 'Escape') { e.preventDefault(); leave(); }
    else if (e.code === 'KeyQ' || e.code === 'KeyE') nextWatch(e.code === 'KeyE' ? 1 : -1);
    else if (e.code === 'Enter' && e.target?.tagName !== 'BUTTON') { e.preventDefault(); if (net.view().canStart) net.start(); }
  });
  window.addEventListener('keyup', e => {
    if (e.code === 'KeyT') swallowT = false;
    if (MOVE[e.code]) held[MOVE[e.code]] = false;
    else if (ACT[e.code] === 'jump' || ACT[e.code] === 'dive') held[ACT[e.code]] = false;
  });
  window.addEventListener('blur', () => { releaseAll(); drag = null; });

  let drag = null;
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    drag = { id: e.pointerId, x: e.clientX, from: e.clientX, fromY: e.clientY, moved: false, mouse: e.pointerType === 'mouse' };
    safe(() => canvas.setPointerCapture(e.pointerId));
  });
  canvas.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (Math.hypot(e.clientX - drag.from, e.clientY - drag.fromY) > 6) drag.moved = true;
    if (drag.moved) stage.look((e.clientX - drag.x) * 0.005, true);
    drag.x = e.clientX;
  });
  const release = e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && e.type === 'pointerup') {
      if (watching !== null) nextWatch(1);
      else if (drag.mouse) press('punch');
    }
    drag = null;
    stage.look(0, false);
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('contextmenu', e => e.preventDefault());

  // ---- touch: a stick and five buttons
  const touch = node(hud, 'div', 'touch');
  const stickPad = node(touch, 'div', 'stick'), knob = node(stickPad, 'div', 'knob');
  let thumb = null;
  const tilt = e => {
    const dx = (e.clientX - thumb.x) / 45, dy = (e.clientY - thumb.y) / 45, d = Math.max(1, Math.hypot(dx, dy));
    stick.x = dx / d; stick.y = dy / d;
    knob.style.transform = `translate(${stick.x * 36}px, ${stick.y * 36}px)`;
  };
  stickPad.addEventListener('pointerdown', e => { thumb = { id: e.pointerId, x: e.clientX, y: e.clientY }; safe(() => stickPad.setPointerCapture(e.pointerId)); });
  stickPad.addEventListener('pointermove', e => { if (thumb?.id === e.pointerId) tilt(e); });
  const unthumb = () => { thumb = null; stick.x = stick.y = 0; knob.style.transform = ''; };
  stickPad.addEventListener('pointerup', unthumb);
  stickPad.addEventListener('pointercancel', unthumb);
  const keys = node(touch, 'div', 'keys3');
  for (const [name, label] of [['prone', '趴'], ['crouch', '蹲'], ['punch', '拳'], ['dive', '扑'], ['jump', '跳']]) {
    const el = node(keys, 'button', 'tap ' + name, label);
    el.addEventListener('pointerdown', e => { e.preventDefault(); A.unlock(); press(name); });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, () => { if (name in held) held[name] = false; });
  }

  // ------------------------------------------------------------ who the camera follows
  const focus = { x: 0, y: 0, z: 0, st: 'run', rush: 0, preview: true };
  const others = () => {
    const left = list.filter(p => p.slot !== net.view().mySlot && p.st !== 'done');
    return (left.length ? left : list).sort((a, b) => b.z - a.z);
  };
  function nextWatch(step) {
    if (watching === null) return;
    const all = others();
    if (!all.length) return;
    const i = all.findIndex(p => p.slot === watching);
    watching = all[(i + step + all.length) % all.length].slot;
    stage.cut();
  }
  function follow(v) {
    const s = net.self();
    focus.preview = v.phase === 'lobby';
    if (focus.preview) { focus.x = focus.y = focus.z = 0; focus.st = 'run'; focus.rush = 0; watching = null; return; }
    // After ringing the bell (or joining late), watch the others.
    const spectating = !s || (s.done && s.time + 2.5 < v.courseTime);
    let p = s;
    if (spectating) {
      const all = others();
      let target = all.find(o => o.slot === watching);
      if (!target || (target.st === 'done' && all.some(o => o.st !== 'done'))) {
        target = all[0];
        watching = target?.slot ?? null;
      }
      p = target || s;
    } else watching = null;
    if (!p) return;
    focus.x = p.x; focus.y = p.st === 'bubble' ? Math.max(p.y, 0) : p.y; focus.z = p.z; focus.st = p.st; focus.rush = p === s ? s.rush : 0;
  }

  // ------------------------------------------------------------ frame loop
  const SEATS = [[0, 0], [-1.5, 1.6], [1.6, 1.6], [-3, 3.2], [0.1, 3.4], [3.2, 3.2]];
  function lineUp() {
    preview.length = 0;
    for (let i = 0; i < lineup.length; i++)
      preview.push({ slot: lineup[i].slot, x: SEATS[i][0], y: 0, z: SEATS[i][1], yaw: Math.PI, st: 'run', posture: 0, punching: false });
    return preview;
  }
  let lastPhase = '', last = 0, clock = 0, hudAt = 0;
  function hudUpdate(v, now) {
    const s = net.self(), t = v.courseTime;
    text(timer, t < 0 ? '0:00.0' : clockText(s?.done ? s.finishTime : t));
    let ahead = 0;
    const mine = at(v.mySlot);
    for (const p of list) if (mine && p.slot !== v.mySlot && (p.st === 'done' && mine.st !== 'done' || p.st !== 'done' && p.z > mine.z)) ahead++;
    text(place, mine && list.length > 1 ? `第 ${ahead + 1} / ${list.length} 名` : '计时赛');
    for (let i = 0; i < dots.length; i++) {
      const p = list[i], dot = dots[i];
      show(dot, !!p);
      if (!p) continue;
      dot.style.left = Math.max(0, Math.min(100, p.z / C.FINISH.z * 100)).toFixed(1) + '%';
      const r = v.racers.find(x => x.slot === p.slot);
      dot.style.background = r?.shirt || '#ffffff';
      dot.classList.toggle('me', p.slot === v.mySlot);
    }
    const who = watching === null ? null : v.racers.find(x => x.slot === watching);
    show(spectate, !!who);
    if (who) text(spectate, `👀 正在观战 ${who.name} · Q / E 或点击切换`);
    const index = C.STAGES.reduce((n, stageInfo, i) => (focus.z >= stageInfo.z0 - 6 ? i : n), -1);
    if (index > shownStage && t >= 0) {
      shownStage = index;
      text(bannerName, `第 ${index + 1} 关 · ${C.STAGES[index].name}`);
      text(bannerHint, C.HINTS[index]);
      bannerUntil = now + 3500;
    }
    show(banner, now < bannerUntil);
    show(count, t < 0.9);
  }
  function frame(now, dt) {
    const v = net.view();
    syncTrack(v.track);
    if (v.phase !== lastPhase) {
      lastPhase = v.phase;
      show(lobby, v.phase === 'lobby');
      show(race, v.phase === 'race');
      show(results, v.phase === 'results');
      show(touch, v.phase === 'race');
      if (v.phase === 'lobby') { refreshLobby(); stage.cut(); fx.update(10); }
    }
    clock += dt;
    if (v.phase === 'race') {
      if (v.courseTime < 0) { for (const k of Object.keys(pending)) pending[k] = false; }
      else net.update(input);
    }
    const lobbying = v.phase === 'lobby';
    if (lobbying) lineUp(); else net.positions(list);
    const people = lobbying ? preview : list;
    follow(v);
    stage.update(dt, lobbying ? clock : v.courseTime, v.seed ?? 1, lobbying ? null : net.world(), focus, people);
    racers3d.update(dt, clock, people, lobbying ? lineup[0]?.slot : v.mySlot, lobbying ? null : net.ghost());
    fx.update(dt);
    stage.render();
    if (v.phase === 'race' && now - hudAt > 90) { hudAt = now; hudUpdate(v, now); }
  }
  function loop(now) {
    requestAnimationFrame(loop);
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
    last = now;
    frame(now, dt);
  }

  const resize = () => stage.resize(window.innerWidth, window.innerHeight);
  window.addEventListener('resize', resize);
  window.addEventListener('message', e => {
    if (e.source !== window.parent || !EMBEDDED || !e.data) return;
    if (e.data.type === 'exit_ok') { sure = true; leave(); return; }
    if (e.data.type === 'init') {
      if (typeof e.data.selfName === 'string' && e.data.selfName) selfName = e.data.selfName.slice(0, 24);
      if (/^#[0-9a-f]{6}$/i.test(e.data.selfShirt)) selfShirt = e.data.selfShirt;
    }
    net.receive(e.data);
  });
  window.addEventListener('pagehide', () => { net.dispose(); A.stopAll(); });

  window.DashDebug = Object.freeze({ net, stage, racers: racers3d, fx, perf: () => stage?.perf?.(), timing: () => latency });

  resize();
  showMuted(A.isMuted());
  net.setLook({});
  refreshLobby();
  A.ambience(true);
  frame(performance.now(), 1 / 60);
  net.ready();                       // the first picture is up: the house may open the door
  requestAnimationFrame(loop);
})();
