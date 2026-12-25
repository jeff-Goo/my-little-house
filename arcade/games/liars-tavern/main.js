/* Wires the table controller to the 3D tavern and builds the brass-and-oak overlays. */
(() => {
  'use strict';
  const GAME = 'liars-tavern';
  const AI = globalThis.TavernAI, Net = globalThis.TavernNet, A = globalThis.TavernAudio, Cards = globalThis.TavernCards;
  const MASKS = [['fox', '🦊 赤狐'], ['wolf', '🐺 灰狼'], ['owl', '🦉 猫头鹰'], ['crow', '🐦‍⬛ 乌鸦']];
  const EMBEDDED = window.parent !== window;
  const calmQuery = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const el = (tag, parent, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    parent?.appendChild(node);
    return node;
  };
  const button = (parent, cls, text, onClick) => {
    const b = el('button', parent, cls, text);
    b.type = 'button';
    b.addEventListener('click', e => { e.stopPropagation(); A.unlock(); onClick(); b.blur(); });
    return b;
  };

  const canvas = document.getElementById('stage'), hud = document.getElementById('hud');
  const post = data => { if (EMBEDDED) window.parent.postMessage(data, '*'); };

  // ------------------------------------------------------------ the 3D tavern
  const stage = globalThis.TavernScene.create(canvas, { reducedMotion: calmQuery });
  let folk = null, cards = null, gun = null;
  const latency = { bootMs: 0, lastMaskMs: 0, lastClickMs: 0 };      // read by TavernDebug.timing()
  const timed = (key, fn) => { const from = performance.now(); fn(); latency[key] = +(performance.now() - from).toFixed(2); };
  if (stage) {
    folk = globalThis.TavernCharacters.create(stage);
    cards = globalThis.TavernCards.create(stage, { audio: A, onPick: () => refresh() });
    gun = globalThis.TavernRevolver.create(stage, { audio: A });
  }

  // ------------------------------------------------------------ overlays
  const vignette = el('div', hud, 'vignette');
  const corner = el('div', hud, 'corner');
  button(corner, 'pill quiet', '起身离开牌桌 · Esc', () => leave());
  // The speaker icon lives in the page as inline SVG.
  const mute = document.getElementById('mute');
  corner.appendChild(mute);
  mute.addEventListener('click', e => { e.stopPropagation(); A.unlock(); toggleMute(); mute.blur(); });
  function showMuted(muted) {
    mute.classList.toggle('off', muted);
    mute.setAttribute('aria-pressed', String(muted));
    mute.title = muted ? '已静音（M 键开启）' : '声音开启（M 键静音）';
  }
  const badge = el('span', corner, 'badge');
  const aside = el('div', hud, 'corner aside');
  const micRow = el('div', aside, 'microw');
  const micButton = button(micRow, 'pill quiet', '🎤 开麦', () => { mic?.toggle(); });
  const muteMicButton = button(micRow, 'pill quiet', '静音麦 · V', () => toggleMicMute());
  const micStatus = el('span', aside, 'badge micstatus');
  micStatus.setAttribute('role', 'status');
  el('span', aside, 'badge lookhint', '拖动空白处或 A / D 环顾 · X 回正');
  micRow.hidden = true;

  const plaque = el('div', hud, 'plaque');
  const plaqueRound = el('div', plaque, 'round');
  const plaqueRank = el('div', plaque, 'rank');
  const status = el('div', plaque, 'status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const timer = el('div', plaque, 'timer');
  const timerFill = el('i', timer);

  const tags = [1, 2, 3].map(seat => {
    const root = el('div', hud, seat === 2 ? 'tag across' : 'tag');
    const bubble = el('div', root, 'bubble');
    const name = el('div', root, 'name');
    const note = el('div', root, 'note');
    return { root, bubble, name, note, until: 0, w: 0, h: 0, at: '', on: false };
  });
  const mine = el('div', hud, 'mine');
  const myBubble = el('div', mine, 'bubble');
  const myName = el('div', mine, 'name');
  const myNote = el('div', mine, 'note');
  let myBubbleUntil = 0;
  // The frame loop never reads layout: sizes are measured only after something changed them.
  const box = { dirty: true, w: 0, h: 0, plaque: 0 };
  const relayout = () => { box.dirty = true; };
  let layoutKey = '';

  const lobby = el('div', hud, 'lobby panel');
  const seatLine = el('div', lobby, 'seatline');
  const maskRow = el('div', lobby, 'row');
  el('span', maskRow, 'label', '换头套');
  const maskButtons = MASKS.map(([id, label]) => button(maskRow, 'pill', label, () => timed('lastMaskMs', () => { table.setMask(id); A.play('card-fan'); })));
  const fillRow = el('div', lobby, 'row');
  const fillButton = button(fillRow, 'pill', '', () => { table.setFillAi(!table.view().fillAi); });
  const lobbyHint = el('span', fillRow, 'hint', '至少需要 2 位玩家（或开启 AI 补位）');
  const startRow = el('div', lobby, 'row');
  const startButton = button(startRow, 'primary', '', () => { table.start(); });
  const soloButton = button(startRow, 'pill', '不等了，独自开一桌', () => { table.startSolo(); });

  const actions = el('div', hud, 'actions');
  const playButton = button(actions, 'primary', '', () => playSelected());
  const callButton = button(actions, 'danger', '⚡ 质疑！(LIAR!) · L', () => callLiar());
  const hint = el('div', actions, 'hint');
  const emotes = el('div', hud, 'emotes');
  AI.EMOTES.forEach(e => button(emotes, 'pill', e.text, () => table.sendEmote(e.id)));

  const banner = el('div', hud, 'banner panel');
  const bannerTitle = el('h2', banner);
  const bannerText = el('p', banner);
  const bannerRow = el('div', banner, 'row');
  const againButton = button(bannerRow, 'primary', '再来一局', () => { table.start(); });
  const carryButton = button(bannerRow, 'primary', '独自继续', () => { table.startSolo(); });
  button(bannerRow, 'pill', '起身离开牌桌', () => leave());

  const stamp = el('div', hud, 'stamp');
  const shroud = el('div', hud, 'shroud');
  const blind = el('div', hud, 'blind');

  const chat = el('div', hud, 'chat');
  const feed = el('div', chat, 'feed');
  feed.setAttribute('aria-live', 'polite');
  const chatBar = el('div', chat, 'chatbar');
  const chatInput = el('input', chatBar);
  chatInput.type = 'text';
  chatInput.maxLength = 48;
  chatInput.placeholder = '说点什么… Enter 发送，Esc 收起';
  chatInput.setAttribute('aria-label', '聊天内容');
  button(chatBar, 'pill', '发送', () => sendChat());
  const chatToggle = button(chat, 'pill', '💬 发言 · T', () => openChat(chatBar.hidden));
  chatBar.hidden = true;
  const lines = [];
  let swallowT = false;
  function openChat(on) {
    chatBar.hidden = !on;
    chat.classList.toggle('open', on);
    if (on) chatInput.focus();
    else { swallowT = false; chatInput.blur(); }
  }
  function sendChat() {
    if (!chatInput.value.trim()) { openChat(false); return; }
    A.unlock();
    if (table.sendChat(chatInput.value)) chatInput.value = '';         // too soon: keep the text
  }
  chatInput.addEventListener('keydown', e => {
    e.stopPropagation();                                              // typing never plays cards
    if (swallowT && e.code === 'KeyT') { e.preventDefault(); return; }
    if (e.isComposing || e.keyCode === 229) return;                   // Enter is finishing an IME word
    if (e.key === 'Enter') { e.preventDefault(); sendChat(); }
    else if (e.key === 'Escape') { e.preventDefault(); openChat(false); }
  });
  // Last four lines; each fades after a while and returns when the chat box is opened.
  function addLine(who, text) {
    const line = el('div', feed, 'line');
    el('b', line, null, who + '：');
    el('span', line, null, text);
    lines.push(line);
    while (lines.length > 4) lines.shift().remove();
    window.setTimeout(() => line.classList.add('old'), 9000);
  }
  const show = (node, on) => { node.hidden = !on; };

  // ------------------------------------------------------------ state -> picture
  let view = null, seen = { round: '', pile: 0, turnId: -1, phase: '', shot: '', reveal: '' };
  let deadline = 0, turnLength = 30000, revealDone = true, stopped = false;

  const local = seat => Net.toLocalSeat(seat, view?.mySeat, view?.seatCount);
  const seatName = seat => (view.seats[seat] ? (seat === view.mySeat ? '你' : view.seats[seat].name) : '');
  const chairs = () => Array.from({ length: view.seatCount }, (_, i) => folk.seatPosition(i));
  const voice = (seat, kind, force) => A.playVoice(kind, view.seats[seat]?.mask, { force });
  const knock = (delay, shake) => stage.kit.after(delay, () => { A.play('table-knock'); if (shake) stage.shake(shake); });

  function say(seatLocal, text, seconds = 2.6) {
    const until = performance.now() + seconds * 1000;
    relayout();
    if (seatLocal === 0) { myBubble.textContent = text; myBubbleUntil = until; return; }
    const tag = tags[seatLocal - 1];
    tag.bubble.textContent = text;
    tag.until = until;
  }
  function shout(text, tone, seconds = 1.4) {
    stamp.textContent = text;
    stamp.className = 'stamp on ' + tone;
    if (!stage) return;
    stage.kit.after(seconds, () => { stamp.className = 'stamp ' + tone; });
  }
  const personality = seat => AI.PERSONALITIES.find(p => p.name === view.seats[seat]?.name);
  function quip(seat, kind) {
    const who = personality(seat);
    if (who) say(local(seat), who.lines[kind][Math.floor(Math.random() * who.lines[kind].length)]);
  }

  // Seats, masks, cards, chambers and moods follow the public state.
  function dressSeats() {
    const s = view.state;
    folk.setLayout(view.seatCount);
    const taken = new Set();
    for (const info of view.seats) {
      const seat = info.seat, at = local(seat);
      taken.add(at);
      if (at === 0) folk.setOwn(info.shirt);
      else {
        folk.setSeat(at, info);
        if (info.ai) folk.setGaze(at, null);
      }
      const alive = s ? s.alive[seat] : true;
      if (at) folk.setCards(at, s ? s.handCounts[seat] : 0);
      folk.setStatus(at, s ? s.chambers[seat] : 0, alive);
      if (at && !alive && view.shot?.seat !== seat) folk.setMood(at, 'eliminated');
    }
    for (let at = 1; at < 4; at++) if (!taken.has(at)) folk.setSeat(at, null);
  }

  function moods() {
    const s = view.state;
    if (!s || s.phase === 'reveal' || s.phase === 'roulette') return;
    const tense = s.phase === 'playing' && s.lastPlay?.count === 3;
    for (let seat = 0; seat < 4; seat++) {
      const at = local(seat);
      if (!at || !s.alive[seat]) continue;
      const mood = s.phase !== 'playing' ? 'idle' : seat === s.turn ? (tense ? 'suspicious' : 'turn')
        : tense && s.lastPlay.seat !== seat ? 'suspicious' : 'idle';
      folk.setMood(at, mood);
    }
    folk.lookAt(s.phase === 'playing' ? local(s.turn) : null);
  }

  function newRound() {
    cards.clearPile();
    gun.rest();
    stage.focus(null);
    folk.reset();
    A.heartbeat(false);
    A.duck(false);
    A.play('card-shuffle');
    revealDone = true;
    stamp.className = 'stamp';
  }

  function picture() {
    view = table.view();
    if (!stage) return;
    const s = view.state;
    const roundKey = s ? `${s.matchId}:${s.round}` : '';
    if (roundKey !== seen.round) {
      newRound();
      seen = { ...seen, round: roundKey, pile: 0, turnId: -1, shot: '', reveal: '' };
      if (s && s.phase === 'dealing') {
        cards.showcase(s.tableRank);
        stage.kit.after(stage.isStill() ? 1.5 : 3.1, () => {
          plaque.classList.add('glint');
          stage.kit.after(0.9, () => plaque.classList.remove('glint'));
        });
      }
      if (s && s.pileCount) { cards.fillPile(s.pileCount); seen.pile = s.pileCount; }
    }
    folk.setMirror(view.mask);
    dressSeats();
    cards.setHand(s && s.alive[view.mySeat] !== false ? view.hand : []);
    if (s && s.pileCount > seen.pile && s.lastPlay) {
      const at = local(s.lastPlay.seat), count = s.pileCount - seen.pile;
      seen.pile = s.pileCount;
      if (at) folk.gesture(at, 'play'); else folk.tapOwn();
      cards.playTo(at, count, folk.handPosition(at));
      say(at, `${count} 张 ${Cards.RANK_NAMES[s.tableRank]}！`);
      if (count === 3) {                                            // a bold claim gets a table slap
        shout('三张！', 'gold', 1);
        if (at) folk.gesture(at, 'slam');
        knock(0.36, 0.07);
        voice(s.lastPlay.seat, 'chuckle');
      } else {
        if (Math.random() < 0.35) quip(s.lastPlay.seat, 'play');
        if (Math.random() < 0.4) voice(s.lastPlay.seat, 'chuckle');
      }
    }
    cards.sweep();
    moods();
    if (s && s.turnId !== seen.turnId) {
      seen.turnId = s.turnId;
      const onClock = view.mode !== 'solo' && s.phase === 'playing' && !view.seats[s.turn]?.ai;
      deadline = onClock ? performance.now() + turnLength : 0;
    }

    // LIAR: the room hushes, the pile is turned up.
    const revealKey = view.reveal ? `${roundKey}:${view.reveal.accused}` : '';
    if (revealKey && revealKey !== seen.reveal && view.reveal.cards) {
      seen.reveal = revealKey;
      const r = view.reveal;
      revealDone = false;
      deadline = 0;
      A.duck(true);
      stage.focus(new stage.THREE.Vector3(0, 0, 0.12), 0.15);
      say(local(r.challenger), '骗子！', 2);
      quip(r.accused, 'play');
      quip(r.challenger, 'liar');
      shout('LIAR!', 'red', 1.1);
      const accused = local(r.accused), caller = local(r.challenger);
      if (accused) folk.setMood(accused, 'accused');
      if (caller) { folk.setMood(caller, 'suspicious'); folk.gesture(caller, 'slam'); }
      else stage.kit.after(0.2, () => folk.tapOwn(0.13));
      knock(0.36, caller ? 0.12 : 0.08);
      const shout2 = Math.random() < 0.5 ? 'liar' : 'liar-alt';
      stage.kit.after(0.36, () => voice(r.challenger, shout2, true));
      stage.kit.after(0.5, () => A.play('card-fan'));
      folk.lookAt(accused);
      cards.reveal(r.cards, r.lied, () => {
        revealDone = true;
        shout(r.lied ? '撒谎！' : '是真的！', r.lied ? 'red' : 'gold', 1.2);
        const loser = local(r.loser);
        if (loser) folk.setMood(loser, 'accused');
        if (loser !== accused && accused) folk.setMood(accused, 'relieved');
        folk.lookAt(loser);
        const winner = r.lied ? r.challenger : r.accused;              // whoever read the table right
        if (local(winner)) folk.gesture(local(winner), 'cheer'); else folk.tapOwn();
        voice(winner, r.lied ? 'laugh' : 'chuckle', true);
        refresh();
      });
    }
    if (s && s.phase === 'roulette' && view.reveal && !view.shot && seen.phase !== 'roulette') {
      const at = local(view.reveal.loser);
      const chair = folk.seatPosition(at);
      stage.focus(chair.clone().multiplyScalar(at ? 0.86 : 0.55), 0.12, 0.9);
      if (at) folk.setMood(at, 'accused');
      folk.lookAt(at);
      cards.lay();
      if (!at) stage.recenter();                         // face the barrel
      gun.arm(at, chair, folk, chair.clone().multiplyScalar(at ? 0.86 : 0.55));
      vignette.classList.toggle('self', !at);
    }
    const shotKey = view.shot ? `${roundKey}:${view.shot.seat}:${view.shot.k}` : '';
    if (shotKey && shotKey !== seen.shot) {
      seen.shot = shotKey;
      const at = local(view.shot.seat), live = view.shot.live;
      gun.fire(live);
      if (live && !at) {
        blind.classList.remove('on');
        void blind.offsetWidth;                          // restart the fade (not in the frame loop)
        blind.classList.add('on');
      }
      shout(live ? '砰——！' : '咔。空弹。', live ? 'red' : 'gold', 1.6);
      if (at) folk.setMood(at, live ? 'eliminated' : 'relieved');
      if (at && !live) say(at, '呼……');
      const survivor = view.shot.seat;
      if (!live) stage.kit.after(0.55, () => voice(survivor, 'sigh', true));
      stage.kit.after(live ? 1.6 : 1.2, () => { stage.focus(null, 1, 0.8); A.duck(false); });
    }
    if (s && s.phase === 'ended' && seen.phase !== 'ended' && Number.isInteger(s.winner)) {
      const winner = s.winner;
      stage.kit.after(0.8, () => {
        if (local(winner)) folk.gesture(local(winner), 'cheer'); else folk.tapOwn(0.13);
        voice(winner, 'laugh', true);
      });
    }
    // The orange border is a plain function of the state: on only while a trigger is waiting to be pulled.
    const inRoulette = !!(s && s.phase === 'roulette' && view.reveal && !view.shot);
    vignette.classList.toggle('on', inRoulette);
    seen.phase = s?.phase || '';
    // Your own fall waits for the shot to be heard before the view sinks.
    stage.setEliminated(!!s && view.mySeat !== null && !s.alive[view.mySeat]);
    shroud.classList.toggle('on', !!s && view.mySeat !== null && !s.alive[view.mySeat]);
    cards.setInteractive(view.canPlay);
    cards.setAside(s?.phase === 'reveal' || s?.phase === 'roulette');
  }

  // ------------------------------------------------------------ state -> words
  function refresh() {
    view = table.view();
    const s = view.state, phase = view.phase, inLobby = phase === 'lobby';
    const humans = view.seats.filter(x => !x.ai).length;
    badge.textContent = view.mode === 'solo' ? '单人酒馆' : `在线联机 · ${humans} 位好友在座`;
    micPeers();
    show(plaque, !inLobby && !!s);
    if (s) {
      plaqueRound.textContent = `第 ${s.round} 轮 · 本轮目标`;
      plaqueRank.textContent = `${Cards.RANK_NAMES[s.tableRank]}（★ 小丑百搭）`;
      status.textContent = phase === 'dealing' ? '洗牌发牌中…' : phase === 'reveal' ? '翻牌见真假…'
        : phase === 'roulette' ? `${seatName(view.reveal?.loser ?? s.turn)} 扣动扳机…` : phase === 'ended' ? '牌局结束'
          : view.mustCall ? '别人都出完了，你只能质疑！' : s.turn === view.mySeat ? '轮到你了' : `${seatName(s.turn)} 正在思量…`;
    }

    show(lobby, inLobby && !view.hostGone);
    if (inLobby) {
      seatLine.textContent = view.mode === 'guest' && !view.seats.length ? '正在敲门，等待房主开桌…'
        : view.seats.map(x => `${x.ai ? '🤖' : '🙂'} ${x.name}`).join('　');
      maskButtons.forEach((b, i) => b.classList.toggle('on', MASKS[i][0] === view.mask));
      const guest = view.mode === 'guest';
      startButton.disabled = guest || !view.canStart;
      startButton.textContent = guest ? '已入座，等待房主发牌…' : view.mode !== 'host' ? '独自入座开局'
        : view.fillAi ? '立即开局（空位由 AI 酒客补齐）' : `立即开局（${view.seats.length} 人桌）`;
      show(fillRow, view.mode !== 'solo');
      fillButton.textContent = `AI 补位：${view.fillAi ? '开' : '关'}`;
      fillButton.classList.toggle('on', view.fillAi);
      fillButton.disabled = view.mode !== 'host';
      show(lobbyHint, !view.canStart);
      show(soloButton, guest);
    }

    const playing = phase === 'playing' && !view.hostGone && view.mySeat !== null && s?.alive[view.mySeat];
    show(actions, playing);
    show(emotes, !inLobby && phase !== 'ended' && view.mySeat !== null && !view.hostGone);
    const canChat = view.mySeat !== null && !view.hostGone;
    show(chat, canChat);
    if (!canChat && !chatBar.hidden) openChat(false);
    chat.classList.toggle('lobbied', inLobby);
    if (playing) {
      const chosen = cards ? cards.selected().length : 0;
      playButton.disabled = !view.canPlay || !chosen;
      playButton.textContent = `出牌（声称全是 ${s.tableRank}）${chosen ? ` · ${chosen} 张` : ''} · Enter`;
      callButton.disabled = !view.canCall;
      hint.textContent = view.canPlay && !chosen ? '点选 1–3 张手牌（按键 1–5）' : '';
    }

    const ended = phase === 'ended' && !!s;
    show(banner, ended || view.hostGone);
    if (view.hostGone) {
      bannerTitle.textContent = '房主离席';
      bannerText.textContent = '牌桌的主人走开了。你可以和三位酒客接着玩。';
    } else if (ended) {
      const me = view.mySeat;
      bannerTitle.textContent = s.winner === me ? '🏆 你赢下了这张桌子！' : `🍻 ${seatName(s.winner)} 赢下了这张桌子`;
      bannerText.textContent = me === null ? '' : `你的得分 ${s.scores[me]} · 全场 ${s.round} 轮 · 空弹 ${s.chambers[me]}/6`;
    }
    show(againButton, ended && view.mode !== 'guest' && !view.hostGone);
    againButton.disabled = !view.canStart;
    if (ended && !view.canStart) bannerText.textContent = '至少需要 2 位玩家（或开启 AI 补位）';
    show(carryButton, view.hostGone || (ended && !view.canStart));

    const noteFor = (info, seat) => (s ? (s.alive[seat] ? `手牌 ${s.handCounts[seat]} · 已空弹 ${s.chambers[seat]}/6` : '已出局')
      : info.ai ? 'AI 酒客' : '好友');
    const bySeat = view.seats.slice().sort((a, b) => local(a.seat) - local(b.seat));
    for (let at = 0; at < 4; at++) {
      const info = bySeat.find(x => local(x.seat) === at), seat = info?.seat;
      const turn = !!info && !!s && s.phase === 'playing' && s.turn === seat;
      if (!at) {
        show(mine, !!info);
        mine.classList.toggle('lobbied', inLobby);
        if (info) { myName.textContent = info.name; myNote.textContent = noteFor(info, seat); }
        mine.classList.toggle('turn', turn);
        continue;
      }
      const tag = tags[at - 1], node = tag.root;
      show(node, !!info);
      if (!info) continue;
      tag.name.textContent = info.name;
      tag.note.textContent = noteFor(info, seat);
      node.classList.toggle('across', 2 * at === view.seatCount);
      node.classList.toggle('turn', turn);
      node.classList.toggle('out', !!s && !s.alive[seat]);
    }
    // Sizes are measured again only when something that decides them has changed.
    const key = [plaque.hidden, view.seatCount, plaqueRank.textContent,
      ...tags.map(t => (t.root.hidden ? '' : `${t.name.textContent}/${t.note.textContent}`))].join('|');
    if (key !== layoutKey) { layoutKey = key; relayout(); }
  }

  function changed() {
    if (stopped) return;
    picture();
    refresh();
  }

  function onEvent(name, data) {
    if (name === 'init') {
      A.setMuted(data.muted);
      stage?.setReducedMotion(data.reducedMotion || calmQuery);
      document.body.classList.toggle('calm', data.reducedMotion || calmQuery);
      showMuted(!!data.muted);
      mic?.setDeafened(!!data.muted);
    } else if (name === 'emote') {
      view = table.view();
      const at = local(data.seat), text = AI.EMOTES.find(e => e.id === data.id)?.text;
      if (!text) return;
      say(at, text);
      if (at) folk?.emote(at, data.id); else folk?.tapOwn(data.id === 'gamble' ? 0.13 : 0.08);
      voice(data.seat, data.id === 'lol' ? 'laugh' : 'chuckle');
      if (data.id === 'gamble' && stage) knock(0.36);
    } else if (name === 'chat') {
      view = table.view();
      const info = view.seats[data.seat];
      if (!info) return;
      const at = local(data.seat);
      addLine(data.seat === view.mySeat ? '你' : info.name, data.text);
      say(at, data.text, 4.5);
      if (at) folk?.talk(at, Math.min(3, 0.8 + data.text.length * 0.06));
      voice(data.seat, 'chuckle');
    } else if (name === 'look') {
      view = table.view();
      const at = local(data.seat);
      if (at) folk?.setGaze(at, data.yaw, data.pitch);
    } else if (name === 'rtc') {
      mic?.receive(data.from, data.msg);
    } else if (name === 'host-gone') {
      mic?.setPeers([], null);
      gun?.rest();
      stage?.focus(null);
      vignette.classList.remove('on');
    }
  }

  // A longer deal so the target card can make its entrance before anyone moves.
  const table = Net.create({ post, onChange: changed, onEvent, timing: { deal: 2900 } });

  // ------------------------------------------------------------ open-mic voice
  let statusTimer = 0;
  function micSay(text) {
    micStatus.textContent = text;
    window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => { micStatus.textContent = ''; }, 6000);
  }
  // Light up whoever is speaking, and let their mask move its mouth.
  function speaking(id, on) {
    if (stopped) return;
    const now = view || table.view();
    const info = now.seats.find(s => s.peerId === (id === 'self' ? now.selfId : id) && !s.ai);
    if (!info) return;
    const at = local(info.seat);
    (at ? tags[at - 1].root : mine).classList.toggle('speaking', on);
    if (on && at) folk?.talk(at, 0.22);
  }
  // Friends talking on the house voice. Only seats lit from here are put out from here.
  const houseLit = new Set();
  function houseSpeaking(data) {
    const talking = new Set(Array.isArray(data.speakingPeers) ? data.speakingPeers : []);
    if (data.localSpeaking) talking.add('self');
    for (const id of talking) { houseLit.add(id); speaking(id, true); }
    for (const id of [...houseLit]) if (!talking.has(id)) { houseLit.delete(id); speaking(id, false); }
  }
  const mic = globalThis.TavernVoice?.create({
    send: (to, payload) => table.sendRtc(to, payload), onSpeaking: speaking, onStatus: micSay,
    onChange(state) {
      if (parentMicOn) {
        micButton.textContent = '🎙️ 已连入小屋语音';
        micButton.classList.remove('on');
        muteMicButton.hidden = true;
        return;
      }
      micButton.textContent = state.asking ? '等待麦克风授权…' : state.on ? '🎙️ 麦已开' : '🎤 开麦';
      micButton.classList.toggle('on', state.on);
      muteMicButton.hidden = !state.on;
      muteMicButton.textContent = state.muted ? '已静音 · V' : '静音麦 · V';
      muteMicButton.classList.toggle('on', state.muted);
    },
  });
  muteMicButton.hidden = true;
  const toggleMicMute = () => { if (mic?.state().on) mic.setMuted(!mic.state().muted); };
  // The mesh is the other humans seated here.
  // The house microphone is already open: this table's own stays off, or everyone is heard twice.
  let parentMicOn = false;
  function setParentMic(on) {
    parentMicOn = !!on;
    micButton.disabled = parentMicOn;
    if (parentMicOn) {
      if (mic && (mic.state().on || mic.state().asking)) mic.disable();
      micButton.textContent = '🎙️ 已连入小屋语音';
      micButton.classList.remove('on');
      muteMicButton.hidden = true;
    } else micButton.textContent = mic?.state().on ? '🎙️ 麦已开' : '🎤 开麦';
  }
  function micPeers() {
    if (!mic) return;
    const online = view.mode !== 'solo' && !view.hostGone && view.mySeat !== null;
    show(micRow, online);
    if (!online && (mic.state().on || mic.state().asking)) mic.disable();
    mic.setPeers(online ? view.seats.filter(s => !s.ai && s.peerId).map(s => s.peerId) : [], online ? view.selfId : null);
  }

  // ------------------------------------------------------------ input
  function playSelected() {
    const ids = cards?.selected() || [];
    if (table.view().canPlay && ids.length) { table.play(ids); cards.clearSelection(); }
  }
  const callLiar = () => { if (table.view().canCall) table.callLiar(); };
  function toggleMute() {
    const muted = A.toggleMute();
    showMuted(muted);
    mic?.setDeafened(muted);
  }
  // The house asks "really leave?" first and answers with `exit_ok`; until then the table plays on.
  let sure = !EMBEDDED;
  function leave() {
    if (stopped) return;
    if (!sure) { post({ v: 1, type: 'exit', game: GAME }); return; }
    stopped = true;
    A.stopAll();
    mic?.close();
    table.exit();
    stage?.dispose();
    if (!EMBEDDED) window.location.href = '../../index.html';
  }

  const ndc = e => ({ x: e.clientX / window.innerWidth * 2 - 1, y: -(e.clientY / window.innerHeight * 2 - 1) });
  // Passive parallax follows the pointer; dragging empty canvas (or A / D) turns your head and holds it.
  let drag = null;
  const turning = { left: false, right: false };
  const point = { x: 0, y: 0, onCanvas: false, dirty: false };
  let cursor = '';
  const setCursor = value => { if (value !== cursor) canvas.style.cursor = cursor = value; };
  window.addEventListener('pointermove', e => {
    if (!stage || stopped) return;
    if (drag && e.pointerId === drag.id) {
      stage.turnHead(-(e.clientX - drag.x) / box.w * 2.8, (e.clientY - drag.y) / box.h * 1.1);
      drag.x = e.clientX;
      drag.y = e.clientY;
      setCursor('grabbing');
      return;
    }
    const p = ndc(e);
    if (e.pointerType === 'mouse') stage.pointer(p.x, p.y);
    point.x = p.x;
    point.y = p.y;
    point.onCanvas = e.target === canvas;
    point.dirty = true;
  });
  function hoverCards() {
    if (!point.dirty || drag) return;
    point.dirty = false;
    setCursor(point.onCanvas && cards.isInteractive() && cards.hover(point) ? 'pointer' : 'default');
  }
  canvas.addEventListener('pointerdown', e => {
    window.focus();
    if (stopped || !stage) return;
    mic?.resume();
    const p = ndc(e);
    const from = performance.now();
    if (cards.hover(p)) {
      if (e.button === 0 && cards.click(p)) latency.lastClickMs = +(performance.now() - from).toFixed(2);
      return;
    }
    if (e.button !== 0 && e.button !== 2) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture?.(e.pointerId);
  });
  const release = () => { drag = null; };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('dblclick', e => { if (stage && !cards.hover(ndc(e))) stage.recenter(); });
  const LOOK_KEYS = { KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right' };
  window.addEventListener('keyup', e => {
    if (e.code === 'KeyT') swallowT = false;
    if (LOOK_KEYS[e.code]) turning[LOOK_KEYS[e.code]] = false;
  });
  window.addEventListener('blur', () => { swallowT = false; turning.left = turning.right = false; drag = null; });
  window.addEventListener('keydown', e => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || stopped) return;
    if (e.target === chatInput || /^(INPUT|TEXTAREA)$/.test(e.target?.tagName || '')) return;
    if (e.code === 'KeyT' && !chat.hidden) { e.preventDefault(); swallowT = true; openChat(true); return; }
    if (LOOK_KEYS[e.code]) { e.preventDefault(); turning[LOOK_KEYS[e.code]] = true; return; }
    if (e.code === 'KeyX') { stage?.recenter(); return; }
    if (e.code === 'KeyV') { toggleMicMute(); return; }
    if (e.code === 'Escape') { e.preventDefault(); leave(); }
    else if (e.code === 'KeyM') toggleMute();
    else if (e.code === 'KeyL') callLiar();
    else if (e.code === 'Enter') {
      if (e.target?.tagName === 'BUTTON') return;
      e.preventDefault();
      playSelected();
    } else if (/^(Digit|Numpad)[1-5]$/.test(e.code)) timed('lastClickMs', () => cards?.toggle(Number(e.code.slice(-1)) - 1));
  });
  window.addEventListener('message', e => {
    if (e.source !== window.parent || !EMBEDDED || !e.data) return;
    if (e.data.type === 'exit_ok') { sure = true; leave(); return; }
    if (e.data.type === 'house-voice-speaking') { houseSpeaking(e.data); return; }
    table.receive(e.data);
    if (typeof e.data.parentMicOn === 'boolean') setParentMic(e.data.parentMicOn);
  });
  window.addEventListener('resize', () => { stage?.resize(); relayout(); });
  window.addEventListener('pagehide', () => { mic?.close(); table.dispose(); A.stopAll(); });

  // ------------------------------------------------------------ frame loop
  const head = stage ? new stage.THREE.Vector3() : null;
  let last = 0, frames = 0;
  function measure() {
    box.dirty = false;
    box.w = window.innerWidth;
    box.h = window.innerHeight;
    box.plaque = plaque.hidden ? 0 : plaque.offsetTop + plaque.offsetHeight;
    for (const tag of tags) {
      if (tag.root.hidden) continue;
      tag.w = tag.root.offsetWidth;
      tag.h = tag.root.offsetHeight;
      tag.at = '';
    }
  }
  let timerShown = false, timerScale = '', myBubbleOn = false;
  function overlays(now) {
    if (box.dirty) measure();
    for (let i = 0; i < tags.length; i++) {
      const tag = tags[i], on = now < tag.until;
      if (on !== tag.on) { tag.on = on; tag.bubble.classList.toggle('on', on); }
      if (tag.root.hidden) continue;
      folk.headPosition(i + 1, head).project(stage.camera);
      if (head.z > 1 || Math.abs(head.x) > 1.35) {                  // behind you, or well out of view
        if (tag.at !== 'away') { tag.at = 'away'; tag.root.style.transform = 'translate3d(-999px, -999px, 0)'; }
        continue;
      }
      const half = Math.max(70, tag.w / 2 + 6);
      const x = Math.max(half, Math.min(box.w - half, (head.x + 1) / 2 * box.w));
      // The far seat's tag stays clear of the rank plaque, the side ones of the corner buttons.
      const across = 2 * (i + 1) === view.seatCount;
      const floor = tag.h + (across ? box.plaque + 4 : 100);
      const y = Math.max(across && !box.plaque ? 0 : floor, (1 - head.y) / 2 * box.h);
      const at = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      if (at !== tag.at) tag.root.style.transform = tag.at = at;
    }
    if ((now < myBubbleUntil) !== myBubbleOn) { myBubbleOn = !myBubbleOn; myBubble.classList.toggle('on', myBubbleOn); }
    const left = deadline ? Math.max(0, deadline - now) : 0;
    if ((left > 0) !== timerShown) { timerShown = left > 0; show(timer, timerShown); relayout(); }
    if (left > 0) {
      const scale = `scaleX(${(left / turnLength).toFixed(3)})`;
      if (scale !== timerScale) { timerFill.style.transform = timerScale = scale; timer.classList.toggle('low', left < 8000); }
    }
  }
  function frame(now) {
    if (stopped) return;
    const gap = now - (last || now);
    const dt = Math.min(0.1, Math.max(0, gap / 1000));
    last = now;
    if (!document.hidden) {
      stage.sample(gap);
      const swivel = (turning.left ? 1 : 0) - (turning.right ? 1 : 0);
      if (swivel) stage.turnHead(swivel * 1.7 * dt, 0);
      table.sendLook(stage.view.yaw, stage.view.pitch);
      stage.update(dt);
      folk.update(dt);
      cards.update(dt);
      hoverCards();
      stage.render();
      overlays(now);
      frames++;
    }
    window.requestAnimationFrame(frame);
  }

  if (!EMBEDDED) table.receive({ v: 1, type: 'init', game: GAME, net: null });
  else refresh();
  if (stage) {
    // Draw the room once, right now: `ready` lets the house cross-fade from the doorway.
    stage.update(0);
    folk.update(0);
    cards.update(0);
    stage.warm();
    stage.render();
    latency.bootMs = Math.round(performance.now());          // since the page began loading
    table.ready();
    stage.glide();
    A.unlock();
    A.startFire();
    stage.kit.after(0.25, () => A.play('door-creak'));       // the door swings as you glide to your chair
    window.requestAnimationFrame(frame);
  } else {
    const sorry = el('div', hud, 'banner panel');
    el('h2', sorry, null, '酒馆的灯点不亮');
    el('p', sorry, null, '这台设备无法启用 WebGL。换一个浏览器，或关掉省电模式后再来。');
    button(sorry, 'primary', '回到小镇', () => leave());
    hud.querySelectorAll('.lobby, .plaque, .actions, .emotes, .tag, .mine').forEach(n => { n.style.display = 'none'; });
    table.ready();
  }
  window.TavernDebug = { table, stage, folk, cards, gun, frames: () => frames, perf: () => stage?.perf() ?? null,
    timing: () => ({ ...latency, perf: stage?.perf() ?? null }) };
})();
