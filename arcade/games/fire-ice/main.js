/* The page: the map and screens, keys, the solo / same-screen loop and the online lobby. The rules live
   in physics.js, partner.js and net-duo.js; drawing in render.js, sound in audio.js, the DOM in ui.js. */
(() => {
  'use strict';
  const Course = globalThis.FireIceCourse, Ph = globalThis.FireIcePhysics, Audio_ = globalThis.FireIceAudio;
  const GAME = 'fire-ice', SAVE = 'arcade.fire-ice.progress', RETRY = 1.5, CELEBRATE = 1.3;
  const safe = fn => { try { return fn(); } catch { return null; } };
  const EMBEDDED = !!window.parent && window.parent !== window;
  const post = data => { if (EMBEDDED) window.parent.postMessage(data, '*'); };
  const $ = id => document.getElementById(id);
  const NAMES = { fire: '火宝', ice: '冰宝' };

  // ------------------------------------------------------------ progress
  const count = Course.LEVELS.length;
  const medals = Array(count).fill(null), best = Array(count).fill(null), found = Array(count).fill(0);
  const saved = safe(() => JSON.parse(localStorage.getItem(SAVE))) || {};
  for (let i = 0; i < count; i++) {
    if (Course.POINTS[saved.medals?.[i]]) medals[i] = saved.medals[i];
    if (saved.best?.[i] > 0) best[i] = Number(saved.best[i]);
    if (saved.gems?.[i] > 0) found[i] = Math.min(Course.LEVELS[i].gems.length, Math.floor(saved.gems[i]));
  }
  function record(i, medal, time, gems) {
    if ((Course.POINTS[medal] || 0) > (Course.POINTS[medals[i]] || 0)) medals[i] = medal;
    if (time > 0 && (best[i] === null || time < best[i])) best[i] = time;
    found[i] = Math.max(found[i], gems);
    safe(() => localStorage.setItem(SAVE, JSON.stringify({ v: 2, medals, best, gems: found })));
    post({ v: 1, type: 'score', game: GAME, value: Course.score(medals) });
    Audio_.medal(medal);
  }

  // ------------------------------------------------------------ state
  const media = safe(() => window.matchMedia('(prefers-reduced-motion: reduce)'));
  let calmHouse = false;
  const canvas = $('view');
  const renderer = globalThis.FireIceRender.create(canvas, { reducedMotion: () => calmHouse || !!media?.matches });
  const partner = globalThis.FireIcePartner.create('fire');
  const held = new Set(), touch = new Set();
  let choice = 'duo';                     // 'duo' | 'solo' | 'online'
  let screen = 'map', level = 0, local = null, sim = null;
  let deadFor = 0, wonFor = 0, acc = 0, last = 0, leaving = false, wasOnline = false, swallowT = false, width = -1;
  let bubbles = [], pings = [];

  const net = globalThis.FireIceNet.create({ post, onEvent(name, data) {
    const now = performance.now(), me = net.view().role;
    if (name === 'init') { calmHouse = data.reducedMotion; Audio_.setMuted(data.muted); }
    else if (name === 'chat') bubbles.push({ el: data.name === '我' ? me : me === 'fire' ? 'ice' : 'fire', text: data.text, until: now + 4000 });
    else if (name === 'ping') { pings.push({ ...data, until: now + 2500 }); Audio_.play('door-chime', 1.4); }
    else if (name === 'start') { choice = 'online'; level = data.level; leaving = false; wonFor = 0; release(); }
    else if (name === 'result') record(data.level, data.medal, data.t, data.gems);
  } });

  const playingOnline = () => choice === 'online' && net.view().mode !== 'solo';
  function release() {
    held.clear();
    touch.clear();
  }
  function load(i) {
    level = i;
    local = Ph.create(Course.LEVELS[i], i);
    partner.reset();
    deadFor = wonFor = acc = 0;
    bubbles = []; pings = [];
  }
  function playLocal(i) {
    load(i);
    screen = 'play';
    release();
  }
  function retry() {
    if (screen !== 'play') return;
    if (playingOnline()) net.restart();
    else load(level);
  }
  function toMap() {
    screen = 'map';
    release();
    Audio_.quiet();
  }
  // The house asks "really leave?" first and answers with `exit_ok`; until then the temple stays open.
  let sure = !EMBEDDED;
  function exit() {
    if (!sure) { release(); post({ v: 1, type: 'exit', game: GAME }); return; }
    Audio_.stopAll();
    net.exit();
  }
  // Esc and the header button: chat → map → town.
  function back() {
    if (!$('chat').hidden) return openChat(false);
    if (screen === 'map') return exit();
    if (!playingOnline()) return toMap();
    const v = net.view();
    if (v.mode === 'host' && v.phase === 'done') return void net.select(level);
    if (leaving) return exit();
    leaving = true;
  }
  function soloFromHere() {
    const kept = net.continueSolo();
    if (!kept) return;
    local = kept.state;
    level = local.index;
    choice = 'solo';
    screen = 'play';
    if (partner.active !== kept.role) partner.swap();
    partner.reset();
    wonFor = deadFor = acc = 0;
  }

  // ------------------------------------------------------------ input
  const any = (...codes) => codes.some(c => held.has(c) || touch.has(c));
  const wasd = () => ({ left: any('KeyA'), right: any('KeyD'), jump: any('KeyW'), use: any('KeyS') });
  const arrows = () => ({ left: any('ArrowLeft'), right: any('ArrowRight'), jump: any('ArrowUp'), use: any('ArrowDown') });
  const one = () => ({ left: any('KeyA', 'ArrowLeft'), right: any('KeyD', 'ArrowRight'), jump: any('KeyW', 'ArrowUp', 'Space'), use: any('KeyS', 'ArrowDown') });

  const sayBox = $('say');
  function openChat(on) {
    if (on && !(screen === 'play' && playingOnline())) return;
    $('chat').hidden = !on;
    release();
    if (on) sayBox.focus();
    else { swallowT = false; sayBox.blur(); }
  }
  function sendChat() {
    if (!String(sayBox.value || '').trim()) return openChat(false);
    if (net.chat(sayBox.value)) { sayBox.value = ''; openChat(false); }     // too soon: keep the text
  }
  sayBox.addEventListener('keydown', e => {
    e.stopPropagation();
    // The T that opened the box may still be held down and repeating.
    if (swallowT && e.code === 'KeyT') { e.preventDefault(); return; }
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') { e.preventDefault(); sendChat(); }
    else if (e.key === 'Escape') { e.preventDefault(); openChat(false); }
  });
  sayBox.addEventListener('beforeinput', e => { if (swallowT && String(e.data).toLowerCase() === 't') e.preventDefault(); });

  window.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Escape') { e.preventDefault(); if (!e.repeat) back(); return; }
    if (e.target === sayBox) return;
    if (e.code === 'KeyM') { if (!e.repeat) Audio_.toggleMute(); return; }
    // The map is ordinary focusable buttons; Enter with none of them focused is the big one.
    if (screen === 'map' && e.code === 'Enter' && !e.repeat && !/^(BUTTON|INPUT)$/i.test(e.target?.tagName || '')) { e.preventDefault(); return enter(); }
    if (screen !== 'play') return;
    if (/^(Arrow|Space|Tab)/.test(e.code)) e.preventDefault();
    held.add(e.code);
    if (e.repeat) return;
    if (e.code === 'KeyR') retry();
    else if (playingOnline()) {
      if (e.code === 'KeyT') { e.preventDefault(); openChat(true); swallowT = true; }
      else if (/^Digit[123]$/.test(e.code)) net.ping(Number(e.code.slice(5)));
    } else if (choice === 'solo' && (e.code === 'KeyQ' || e.code === 'Tab')) partner.swap();
    else if (choice === 'solo' && e.code === 'KeyE') partner.toggle();
  });
  window.addEventListener('keyup', e => {
    if (e.code === 'KeyT') swallowT = false;
    held.delete(e.code);
  });
  window.addEventListener('blur', () => { release(); swallowT = false; });

  const click = (id, fn) => $(id).addEventListener('click', () => { $(id).blur(); fn(); });
  click('retry', retry);
  click('mute', () => Audio_.toggleMute());
  click('back', back);
  click('swap', () => partner.swap());
  click('follow', () => partner.toggle());
  click('talk', () => openChat($('chat').hidden));
  click('send', sendChat);
  for (const id of [1, 2, 3]) click('ping' + id, () => net.ping(id));
  for (const [id, code] of [['pad-left', 'ArrowLeft'], ['pad-right', 'ArrowRight'], ['pad-jump', 'ArrowUp'], ['pad-use', 'ArrowDown']]) {
    const button = $(id);
    button.addEventListener('pointerdown', e => {
      e.preventDefault();
      // Touch drives one character: in two-player mode that is the fire one.
      touch.add(choice === 'duo' ? { ArrowLeft: 'KeyA', ArrowRight: 'KeyD', ArrowUp: 'KeyW', ArrowDown: 'KeyS' }[code] : code);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(type, () => {
      touch.delete(code);
      touch.delete({ ArrowLeft: 'KeyA', ArrowRight: 'KeyD', ArrowUp: 'KeyW', ArrowDown: 'KeyS' }[code]);
    });
  }

  // The big button and Enter: straight into the next chapter to clear; online the host starts the chosen one.
  const nextChapter = () => {
    if (!medals[level] && Course.unlocked(medals, level)) return level;
    const next = medals.findIndex((m, i) => !m && Course.unlocked(medals, i));
    return next < 0 ? level : next;
  };
  function enter() {
    if (screen !== 'map') return;
    if (choice !== 'online') return playLocal(nextChapter());
    const v = net.view();
    if (v.mode === 'host' && v.hasPartner) net.start();
  }
  const ui = globalThis.FireIceUI.create(document, {
    exit,
    mode(next) { choice = next; leaving = false; },
    chapter(i) {
      if (!Course.unlocked(medals, i)) return;
      if (choice !== 'online') playLocal(i);
      else if (net.select(i)) level = i;
    },
    role: el => net.choose(el),
    enter,
  });

  window.addEventListener('message', e => {
    if (e.source !== window.parent || !EMBEDDED || !e.data) return;
    if (e.data.type === 'exit_ok') { sure = true; exit(); return; }
    net.receive(e.data);
  });
  window.addEventListener('pagehide', () => { net.dispose(); Audio_.stopAll(); });

  // ------------------------------------------------------------ what to show
  function mapModel(v) {
    const online = choice === 'online';
    let lobby = null;
    if (online) {
      const host = v.mode === 'host';
      const status = v.mode === 'solo' ? '还没有联机：回到房子里开房或加入房间，再进入神庙。'
        : v.full ? '这一桌已经有两个人了。'
          : v.hasPartner ? `同伴：${v.partnerName}　你是${NAMES[v.role]}。${host ? '选章节后开始。' : `等房主开始第 ${level + 1} 章。`}`
            : host ? '等待同伴进入游戏…' : '正在入座…';
      lobby = { status, host, role: v.role, canStart: host && v.hasPartner };
    }
    const go = !online ? { chapter: nextChapter(), ready: true, first: !medals.some(Boolean), note: '' }
      : { chapter: level, ready: lobby.canStart, first: true, note: lobby.canStart ? '' : v.mode === 'solo' ? '先在房子里联机' : v.full ? '这一桌已满' : lobby.host ? '等同伴入座' : '等房主开始' };
    return {
      enter: go, mode: choice, selected: online ? level : go.chapter, score: Course.score(medals), pickable: !online || v.mode === 'host', lobby,
      chapters: Course.LEVELS.map((l, i) => ({ i, name: l.name, open: Course.unlocked(medals, i), medal: medals[i], best: best[i], gems: found[i], total: l.gems.length })),
    };
  }
  function resultPanel(i, result, buttons) {
    const lv = Course.LEVELS[i];
    return { title: '过关！', medal: result.medal, lines: [`用时 ${result.t.toFixed(1)}s　标准 ${lv.par}s`, `宝石 ${result.gems}/${lv.gems.length}`], buttons };
  }
  function panelModel(v) {
    if (screen !== 'play') return null;
    const following = level + 1 < count && Course.unlocked(medals, level + 1);
    if (!playingOnline()) {
      if (!local.won || wonFor < CELEBRATE) return null;
      return resultPanel(level, { t: local.time, gems: Ph.collected(local), medal: Ph.medal(local, Course.LEVELS[level].par) }, [
        { text: '再玩一次', fn: () => load(level) },
        ...(following ? [{ text: '下一章', primary: true, fn: () => load(level + 1) }] : []),
        { text: '章节地图', fn: toMap }]);
    }
    const host = v.mode === 'host';
    if (v.phase === 'paused') return { title: '同伴掉线了', lines: [`等待重连… ${Math.ceil(v.pauseLeft)} 秒`] };
    if (v.phase === 'offer') return { title: '同伴没有回来', lines: ['可以保留现在的进度，一个人继续。'], buttons: [
      { text: '单人继续', primary: true, fn: soloFromHere }, { text: '返回小镇', fn: exit }] };
    if (leaving) return { title: '离开这一局？', lines: ['同伴还在神庙里。再按一次 Esc 返回小镇。'], buttons: [
      { text: '继续游戏', primary: true, fn: () => { leaving = false; } }, { text: '返回小镇', fn: exit }] };
    if (v.phase === 'done' && v.result && wonFor >= CELEBRATE) return resultPanel(level, v.result, host ? [
      { text: '再玩一次', fn: () => net.start() },
      ...(following ? [{ text: '下一章', primary: true, fn: () => { if (net.select(level + 1)) { level += 1; net.start(); } } }] : []),
      { text: '章节地图', fn: () => net.select(level) }] : [{ text: '等房主选择…', disabled: true, fn() {} }]);
    return null;
  }
  function hudModel(s, v) {
    const lv = Course.LEVELS[level], tally = el => [s.gems.filter(g => g.el === el && g.taken).length, s.gems.filter(g => g.el === el).length];
    const wing = globalThis.FireIceUI.WINGS.find(w => w[0] === lv.theme);
    return {
      level, name: lv.name, wing: wing[1], theme: lv.theme, tip: lv.tip, time: Math.round(s.time * 10) / 10, par: lv.par,
      fire: tally('fire'), ice: tally('ice'), muted: Audio_.isMuted(), mode: playingOnline() ? 'online' : choice === 'solo' ? 'solo' : 'duo',
      follow: partner.mode === 'follow', active: partner.active,
    };
  }

  // ------------------------------------------------------------ the loop
  function stepLocal(dt) {
    acc += dt;
    while (acc >= Ph.DT) {
      acc -= Ph.DT;
      if (local.won) { wonFor += Ph.DT; continue; }
      if (local.dead) {
        if ((deadFor += Ph.DT) >= RETRY) load(level);
        continue;
      }
      Ph.step(local, choice === 'solo' ? partner.inputs(local, one()) : { fire: wasd(), ice: arrows() });
      if (local.won) record(level, Ph.medal(local, Course.LEVELS[level].par), Math.round(local.time * 100) / 100, Ph.collected(local));
    }
  }
  function frame(now) {
    const dt = last ? Math.min(0.1, Math.max(0, (now - last) / 1000)) : 0;
    last = now;
    if (canvas.clientWidth !== width) resize();
    let v = net.view();
    const online = v.mode !== 'solo';
    if (online && !wasOnline) { choice = 'online'; screen = 'map'; }
    wasOnline = online;
    if (playingOnline()) {
      net.update(one());
      v = net.view();
      level = v.level;
      // In the lobby the map covers a still picture of the chosen chapter.
      screen = v.phase === 'lobby' || !net.state() ? 'map' : 'play';
      sim = net.state() || (sim && sim.index === level && sim.tick === 0 ? sim : Ph.create(Course.LEVELS[level], level));
      wonFor = v.phase === 'done' ? wonFor + dt : 0;
    } else {
      if (choice === 'online' && screen === 'play') screen = 'map';
      if (screen === 'play') stepLocal(dt);
      sim = local;
    }
    if (screen !== 'play') leaving = false;
    bubbles = bubbles.filter(b => b.until > now);
    pings = pings.filter(p => p.until > now);
    const { cues, loops } = renderer.draw(sim, dt, {
      pings, bubbles, countdown: screen === 'play' && playingOnline() ? v.countdown : 0,
      marker: screen === 'play' && !playingOnline() && choice === 'solo' ? partner.active : null,
    });
    if (screen === 'play') for (const c of cues) Audio_.cue(c);
    Audio_.bed('lift', screen === 'play' && loops.lift);
    Audio_.bed('fan', screen === 'play' && loops.fan);
    const dead = screen === 'play' && sim.dead;
    ui.toast(dead ? `${NAMES[dead.el]}倒下了 · 马上重来` : null);
    ui.hud(hudModel(sim, v));
    ui.map(screen === 'map' ? mapModel(v) : null);
    ui.panel(panelModel(v));
    if (screen !== 'play' && !$('chat').hidden) openChat(false);
  }
  function loop(now) {
    frame(now);
    window.requestAnimationFrame(loop);
  }
  function resize() {
    width = canvas.clientWidth;
    renderer.resize(width, window.devicePixelRatio);
  }
  window.addEventListener('resize', resize);

  window.FireIceDebug = Object.freeze({
    net, partner, renderer, state: () => sim, screen: () => screen, choice: () => choice, progress: () => ({ medals, best, gems: found }),
    load: playLocal,
  });
  load(0);
  Audio_.ambience(true);
  frame(performance.now());
  net.ready();                       // the first picture is up: the house may open the door
  window.requestAnimationFrame?.(loop);
})();
