/* HAPPY RACE · entry: renderer, 60 Hz loop, input, records, the online link and the messages to the room. */
(() => {
  'use strict';
  const GAME = 'sunset-circuit', SAVE = 'arcade.sunset-circuit.v2', OLD_GHOST = 'arcade.sunset-circuit.ghost';
  const host = globalThis.window, framed = !!(host.parent && host.parent !== host);
  const post = (type, value) => { if (framed) host.parent.postMessage({ v: 1, type, game: GAME, value }, '*'); };
  const $ = id => document.getElementById(id);
  const card = $('card');
  let init = { muted: false, reducedMotion: !!host.matchMedia?.('(prefers-reduced-motion: reduce)').matches };
  // Listen from the first script turn: the room's init can arrive before anything is built.
  let context = null, onRoom = () => {};
  host.addEventListener('message', e => {
    const d = e.data;
    if (e.source !== host.parent || !d || d.v !== 1) return;
    if (d.type === 'init' && d.game === GAME) {
      init = { muted: !!d.muted, reducedMotion: !!d.reducedMotion };
      context = d.net || null;
    } else if (d.type === 'net_ctx') context = d.net || null;
    else if (d.type !== 'table_recv' && d.type !== 'exit_ok') return;
    onRoom(d);
  });
  const exit = () => { post('exit'); if (!framed) location.href = '../../index.html'; };

  // Without a 3D engine or WebGL there is still a way out, and the doorway light still lifts.
  function fail(text) {
    card.replaceChildren();
    const p = document.createElement('p'), back = document.createElement('button');
    p.textContent = text; back.textContent = '返回小镇 (Esc)'; back.onclick = exit;
    card.appendChild(p); card.appendChild(back);
    card.hidden = false;
    host.addEventListener('keydown', e => { if (e.code === 'Escape') exit(); });
    post('ready');
  }
  const THREE = globalThis.THREE;
  if (!THREE) return fail('HAPPY RACE 暂时打不开：3D 引擎没有载入。');
  const canvas = $('view');
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); }
  catch { return fail('这台设备没有可用的 3D 画面（WebGL）。'); }
  const cap = Math.min(1.5, host.devicePixelRatio || 1);
  renderer.setPixelRatio(cap);

  const Core = globalThis.CircuitCore, Tracks = globalThis.CircuitTracks;
  const Scene = globalThis.CircuitScene.create(THREE), Stage = globalThis.CircuitScene.stage(THREE), Sound = globalThis.CircuitAudio.create();
  const HudKit = globalThis.CircuitHud, Hud = HudKit.create($('hud'));
  const { clockText } = HudKit;

  // ------------------------------------------------ records and settings
  const data = { config: { mode: 'race', track: 'coast', kart: 'sunset', color: '#ffb23d', tier: 'veteran', items: true, backfill: true }, records: {},
    settings: { assist: false, distance: 'mid', units: 'kmh', quality: 'auto', calm: null, mix: { engine: 1, sfx: 1, ui: 1 } } };
  const read = key => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
  const saved = read(SAVE);
  if (saved) {
    Object.assign(data.config, saved.config); Object.assign(data.records, saved.records);
    Object.assign(data.settings, saved.settings, { mix: { ...data.settings.mix, ...saved.settings?.mix } });
  }
  // The old coast ghost ran on a flat road: keep its lap time, never its trace.
  const old = read(OLD_GHOST);
  if (old && Number.isFinite(old.time) && !data.records.coast?.lap) data.records.coast = { ...data.records.coast, lap: old.time };
  if (!Tracks.get(data.config.track)) data.config.track = 'coast';
  if (data.config.mode === 'online') data.config.mode = 'race';        // joining is decided by where we are now
  const save = () => { try { localStorage.setItem(SAVE, JSON.stringify(data)); } catch {} };
  const settings = data.settings;
  const calm = () => (settings.calm === null ? init.reducedMotion : !!settings.calm);
  const DISTANCE = { near: .85, mid: 1, far: 1.22 };

  // ------------------------------------------------ state
  let state = null, cup = null, loader = null, builtId = '', phase = 'lobby', acc = 0, last = 0, muted = init.muted, endAt = 0;
  let live = false, spectating = false, verdict = null, posted = false;
  let trace = [], steps = 0, ghost = null, resetAsked = false;
  const keys = new Set(), ghostPose = [0, 0, 0, 0], cmd = { up: false, down: false, left: false, right: false, drift: false, item: false, reset: false, steer: undefined };
  const down = (a, b) => keys.has(a) || keys.has(b);
  function inputs() {
    cmd.up = down('KeyW', 'ArrowUp') || keys.has('TouchGas'); cmd.down = down('KeyS', 'ArrowDown');
    cmd.left = down('KeyA', 'ArrowLeft'); cmd.right = down('KeyD', 'ArrowRight');
    cmd.drift = down('ShiftLeft', 'ShiftRight') || keys.has('Space'); cmd.item = keys.has('KeyE'); cmd.reset = resetAsked;
    cmd.steer = undefined;
    if (settings.assist && state && !cmd.drift) {
      // A nudge off the walls, never more than the wheel itself could do.
      const k = state.player, node = Core.trackOf(state.trackId).nodes[k.i];
      const out = Math.sin(k.dir - node.h), near = Math.abs(k.side) - 5;
      if (near > 0 && out * k.side > -.05 * Math.abs(k.side)) {
        const user = (cmd.left ? 1 : 0) - (cmd.right ? 1 : 0);      // + is left, like the sim's steer and side
        cmd.steer = Math.max(-1, Math.min(1, user - Math.sign(k.side) * Math.min(.8, near * .18 + Math.abs(out))));
      }
    }
    return cmd;
  }

  // ------------------------------------------------ the online link
  const net = globalThis.CircuitNet.create({
    post: (payload, to) => { if (framed) host.parent.postMessage({ v: 1, type: 'table_send', game: GAME, payload, ...(to && { to }) }, '*'); },
    on: {
      lobby: () => refresh(),
      start: (race, info) => { spectating = info.spectator; lobbyClosed(); enter(race, true); },
      results: table => { verdict = table; endAt = state ? Math.max(state.t + 1, (state.player.finish ?? -9) + 3.5) : 0; },
      back: () => { if (live) toLobby(); else refresh(); },
      hostLost: () => hostGone(),
    },
  });
  const connected = () => !!context?.online && net.role !== 'solo';
  function syncNet() {
    const c = data.config;
    net.setSelf({ kart: c.kart, color: c.color, away: c.mode !== 'online' });
    if (net.role === 'host') net.setSettings({ track: c.track, tier: c.tier, items: c.items, backfill: c.backfill });
  }
  let wasRole = 'solo';
  function setContext(next) {
    net.setContext(next);
    // Walking in as a guest opens the friends tab, ready to join.
    if (net.role === 'guest' && wasRole !== 'guest' && phase === 'lobby') data.config.mode = 'online';
    wasRole = net.role;
    syncNet();
    refresh();
  }
  onRoom = d => {
    if (d.type === 'exit_ok') { sure = true; leave(); }
    else if (d.type === 'init') { setMuted(init.muted); setContext(context); }
    else if (d.type === 'net_ctx') setContext(context);
    else net.receive(d.msg);
  };

  // ------------------------------------------------ lobby
  const model = () => ({ ...data.config, records: data.records, net: connected() ? net.view() : null, connected: connected(), muted });
  const lobby = globalThis.CircuitLobby.create($('lobby'), {
    pick(patch) { Sound.unlock(); Object.assign(data.config, patch); save(); syncNet(); if (patch.track) warm(patch.track); refresh(); },
    start: () => begin(),
    ready: () => { Sound.unlock(); syncNet(); net.setSelf({ ready: !net.view().ready }); refresh(); },
    settings: () => { Sound.unlock(); settingsPanel.open({ title: '设置', buttons: [['完成', closePanel]] }); },
    mute: () => { Sound.unlock(); setMuted(!muted); },
    exit: () => leave(),
    drag: dx => Stage.drag(dx),
  });
  function lobbyClosed() { lobby.hide(); closePanel(); card.hidden = true; }
  function refresh() {
    if (phase !== 'lobby') return;
    Stage.show(data.config.kart, data.config.color);
    lobby.render(model());
  }
  // The house asks "really leave?" first and answers with `exit_ok`; until then the race goes on.
  let sure = !framed;
  function leave() {
    if (!sure) return post('exit');
    Sound.exit(); net.leave(); exit();
  }
  // Build a track's meshes a slice at a time, in the background.
  function warm(id) {
    if (builtId === id) return;
    builtId = id;
    loader = Scene.load(id, renderer, [data.config.kart, ...Core.RIVALS.map(r => r.kart)]);
  }
  function toLobby() {
    phase = 'lobby'; cup = null; live = false; spectating = false; verdict = null; card.hidden = true; Hud.hide(); Sound.setPaused(true); keys.clear();
    closePanel();
    $('touch').hidden = true; $('tools').hidden = true;
    Stage.show(data.config.kart, data.config.color);
    syncNet();
    lobby.show(model());
    warm(data.config.track);
  }

  // ------------------------------------------------ racing
  function begin(nextRound) {
    Sound.unlock();
    const c = data.config;
    if (c.mode === 'online') {
      if (net.role !== 'host' || !connected()) return;
      syncNet();
      const race = net.hostStart();
      if (!race) return;
      spectating = false;
      lobbyClosed();
      return enter(race, true);
    }
    const opts = { track: c.track, kart: c.kart, color: c.color, tier: c.tier, items: c.items, seed: (Date.now() & 0x7fffffff) };
    if (!nextRound) cup = c.mode === 'gp' ? Core.cup.create(opts) : null;
    const race = cup ? Core.cup.race(cup) : Core.createRace({ ...opts, mode: c.mode });
    save();
    lobbyClosed();
    enter(race, false);
  }
  function enter(race, online) {
    state = race; live = online; phase = 'loading'; verdict = null; posted = false; acc = 0; endAt = 0;
    trace = []; steps = 0; keys.clear(); resetAsked = false;
    Hud.hide();
    warm(race.trackId);
    if (!loader) arrive();
  }
  function arrive() {
    phase = 'race'; card.hidden = true;
    Scene.setField(state);
    ghost = state.mode === 'tt' ? data.records[state.trackId]?.ghost || null : null;
    $('touch').hidden = spectating; $('tools').hidden = false;
    Hud.show(); Sound.setPaused(false);
    Sound.events({ events: ['beep'], player: state.player });
    canvas.focus?.();
  }
  function closePanel() { if (settingsPanel.isOpen) settingsPanel.close(); }
  const settingsPanel = HudKit.panel($('panel'), () => ({ settings, muted }), {
    change(patch) { Object.assign(settings, patch); save(); quality(); },
    mix(bus, value) { settings.mix[bus] = value; Sound.setMix(bus, value); save(); },
    preview(bus) {
      Sound.unlock();
      const [clip, seconds] = bus === 'engine' ? ['engine-loop', .9] : bus === 'sfx' ? ['turbo-boost', 0] : ['item-ready', 0];
      Sound.play(clip, { preview: true, bus, seconds });
    },
    mute() { setMuted(!muted); },
  });
  function pause() {
    if (phase !== 'race' || settingsPanel.isOpen) return;
    keys.clear();
    // Online nothing stops: the panel opens over a kart that coasts.
    if (!live) { phase = 'paused'; Sound.setPaused(true); }
    settingsPanel.open({ title: '暂停', online: live,
      buttons: [['继续 (Esc)', resume], ...(live ? [] : [['重新开始', () => { resume(); begin(); }]]), ['返回大厅', abandon], ['返回小镇', leave]] });
  }
  function resume() {
    closePanel();
    if (phase === 'paused') { phase = 'race'; last = 0; Sound.setPaused(false); }
    canvas.focus?.();
  }
  function abandon() { if (live) net.endRace(); toLobby(); }
  function hostGone() {
    const offer = live && !spectating;
    if (!live) return refresh();
    Sound.stopLoops(); closePanel(); keys.clear(); phase = 'lost';
    const buttons = [...(offer ? [['继续打人机', () => {
      const solo = net.continueSolo();
      if (!solo) return toLobby();
      state = solo; live = false; phase = 'race'; card.hidden = true; acc = 0;
    }, true]] : []), ['返回大厅', () => { net.endRace(); toLobby(); }]];
    HudKit.results(card, { title: '房主断开了', rows: [], points: null, note: ['联机比赛无法继续。'], buttons });
  }

  function lapDone() {
    const me = state.player, lap = me.lapTimes[me.lapTimes.length - 1], record = data.records[state.trackId] ||= {};
    if (!Number.isFinite(lap)) return;
    const best = !record.lap || lap < record.lap;
    if (record.lap) Hud.delta(lap - record.lap);
    if (best) record.lap = lap;
    if (state.mode === 'tt' && (!record.ghost || lap < record.ghostLap)) { record.ghost = trace; record.ghostLap = lap; ghost = trace; }
    if (me.finish === null) Hud.say(me.lap === state.laps - 1 ? '最后一圈!' : best ? `新纪录圈 ${clockText(lap)}` : `单圈 ${clockText(lap)}`, 2);
    trace = [];
    steps = 0;
    save();
  }
  function showResults() {
    phase = 'results'; Hud.hide(); $('touch').hidden = true; $('tools').hidden = true; Sound.stopLoops(); closePanel();
    const me = state.player, rows = verdict || Core.results(state), place = 1 + rows.findIndex(r => r.me);
    const finished = !spectating && me.finish !== null;
    const note = [];
    let value = 0;
    if (finished) {
      value = Core.score(me.finish, place);
      const record = data.records[state.trackId] ||= {};
      if (state.laps === 3 && (!record.race || me.finish < record.race)) record.race = me.finish;
      save();
    }
    const title = state.mode === 'tt' ? '⏱ 计时完成' : spectating ? '🏁 比赛结束' : place === 1 ? '🏆 冠军！' : `🏁 第 ${place} 名`;
    const send = v => { if (!posted) { posted = true; post('score', v); } };

    if (cup) {
      Core.cup.record(cup, state);
      if (!Core.cup.done(cup)) return HudKit.results(card, { title: `第 ${cup.round} 站 · 第 ${place} 名`, rows, points: cup.points,
        note: [`积分赛 ${cup.round} / ${cup.tracks.length}`], buttons: [['下一站', () => begin(true), true], ['返回大厅', toLobby]] });
      const standings = Core.cup.standings(cup), mine = 1 + standings.findIndex(s => s.id === me.id), total = Core.cup.score(cup);
      send(total);
      return HudKit.results(card, { title: mine === 1 ? '🏆 大奖赛冠军！' : `🏁 大奖赛第 ${mine} 名`, rows, points: cup.points,
        note: [`总积分 ${cup.points[me.id] || 0} · 大奖赛得分 ${total}`], buttons: [['再来一场', () => begin(), true], ['返回大厅', toLobby]] });
    }
    // Time trial has no rivals, so it posts no score: it would always earn the winner's bonus.
    if (state.mode === 'tt') note.push(`本赛道最佳单圈 ${clockText(data.records[state.trackId]?.lap ?? 0)}`);
    else if (finished) { send(value); note.push(`得分 ${value}`); }
    const again = live ? () => {
      if (net.role === 'host') { net.endRace({ rematch: true }); return begin(); }
      net.endRace(); toLobby(); net.setSelf({ ready: true }); refresh();
    } : () => begin();
    HudKit.results(card, { title, rows, points: null, note, buttons: [['再来一场', again, true], ['返回大厅', abandon]] });
  }

  function fixed() {
    Scene.snapshot(state);
    if (live) net.tick(inputs()); else Core.step(state, inputs());
    resetAsked = false;                                  // one press, one trip back to the road
    Scene.events(state);
    Sound.events(state);
    const me = state.player;
    if (state.count <= 0 && me.finish === null && state.mode === 'tt' && ++steps % 6 === 0)
      trace.push([me.x, me.y, me.z, me.h].map(v => Math.round(v * 100) / 100));
    if (spectating) return;
    if (state.events.includes('lap') || state.events.includes('finallap') || state.events.includes('finish')) lapDone();
    if (state.events.includes('trick')) Hud.say('特技加速！', 1);
    if (state.events.includes('finish') && !live) endAt = state.t + 3.5;      // a slow orbit before the table
  }
  function advance(dt) {
    if (phase !== 'race' && phase !== 'results') return;
    acc += dt;
    for (let n = 0; acc >= Core.DT && n < 6; n++) { acc -= Core.DT; fixed(); }
    if (acc >= Core.DT) acc = 0;
  }

  // ------------------------------------------------ drawing
  let ratio = cap, slow = 0, average = 16;
  function quality() {
    const next = settings.quality === 'high' ? cap : settings.quality === 'balanced' ? Math.min(1, cap) : slow ? Math.min(1, cap) : cap;
    if (next !== ratio) { ratio = next; renderer.setPixelRatio(ratio); resize(); }
  }
  function frame(now) {
    host.requestAnimationFrame(frame);
    const raw = last ? now - last : 16, dt = Math.min(.1, last ? raw / 1000 : 0);
    last = now;
    average += (Math.min(100, raw) - average) * .03;
    if (settings.quality === 'auto' && !slow && average > 24) { slow = 1; quality(); }
    net.update();
    if (loader) {
      const progress = loader.pump(phase === 'loading' ? 12 : 4);
      lobby.warm(progress.done ? 1 : progress.progress, progress.done ? '赛道已就绪' : `${progress.label} ${Math.round(progress.progress * 100)}%`);
      if (progress.done) { loader = null; if (phase === 'loading') arrive(); }
      else if (phase === 'loading') {
        card.replaceChildren();
        const p = document.createElement('p');
        p.textContent = `正在进入 HAPPY RACE… ${progress.label} ${Math.round(progress.progress * 100)}%`;
        card.appendChild(p);
        card.hidden = false;
      }
    }
    if (phase === 'lobby') {
      Stage.update(dt, calm());
      return renderer.render(Stage.scene, Stage.camera);
    }
    if (!state || phase === 'paused' || phase === 'loading' || phase === 'lost') return;
    advance(dt);
    if (phase === 'race') {
      Sound.update(state, cmd, dt);
      Hud.update(state, dt, { units: settings.units, spectator: spectating });
      if (endAt && state.t >= endAt) showResults();
    }
    let g = null;
    if (ghost && phase === 'race' && state.count <= 0) {
      const i = Math.floor((state.t - state.player.lapStart) * 10);
      if (ghost[i]) { for (let k = 0; k < 4; k++) ghostPose[k] = ghost[i][k]; g = ghostPose; }
    }
    Scene.sync(state, acc / Core.DT, dt, { calm: calm(), lookBack: keys.has('KeyQ'), distance: DISTANCE[settings.distance] || 1, ghost: g });
    renderer.render(Scene.scene, Scene.camera);
  }
  // Animation frames stop in a hidden page; a friend's race must not.
  let hiddenAt = 0;
  host.setInterval?.(() => {
    if (!document.hidden || !live) { hiddenAt = 0; return; }
    const now = Date.now(), dt = hiddenAt ? Math.min(.25, (now - hiddenAt) / 1000) : .05;
    hiddenAt = now;
    net.update();
    for (let left = dt; left >= Core.DT && phase === 'race'; left -= Core.DT) fixed();
    net.update();
  }, 50);

  function resize() {
    const w = host.innerWidth || 960, h = host.innerHeight || 540;
    renderer.setSize(w, h, false);
    Scene.resize(w, h);
    Stage.resize(w, h);
  }
  function setMuted(value) {
    muted = value;
    Sound.setMuted(muted);
    $('mute').textContent = muted ? '🔇 (M)' : '🔊 (M)';
    refresh();
  }

  host.addEventListener('keydown', e => {
    Sound.unlock();
    if (e.code === 'Escape') {
      e.preventDefault();
      if (e.repeat) return;
      if (settingsPanel.isOpen) resume();
      else if (phase === 'race') pause();
      else if (phase === 'results') abandon();
      else if (phase === 'lobby') leave();
      return;
    }
    if (e.code === 'KeyM' && !e.repeat) return setMuted(!muted);
    if (settingsPanel.isOpen) return;
    if (phase !== 'race') {
      if (e.code === 'Enter' && !e.repeat && e.target?.tagName !== 'BUTTON') {
        e.preventDefault();
        if (phase === 'lobby') { if (data.config.mode === 'online' && net.role === 'guest') net.setSelf({ ready: !net.view().ready }); else begin(); }
        else card.querySelector?.('button')?.click();
      }
      return;
    }
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    keys.delete('TouchGas');
    if (e.code === 'KeyR' && !e.repeat) resetAsked = true;
    keys.add(e.code);
  });
  host.addEventListener('keyup', e => keys.delete(e.code));
  host.addEventListener('blur', () => { keys.clear(); if (phase === 'race' && !live) pause(); Sound.setPaused(true); });
  host.addEventListener('focus', () => { if (live && phase === 'race') Sound.setPaused(false); });
  host.addEventListener('pointerdown', () => { Sound.unlock(); if (live && phase === 'race') Sound.setPaused(false); });
  host.addEventListener('pagehide', () => { net.leave(); Sound.exit(); });
  host.addEventListener('resize', resize);
  for (const button of document.querySelectorAll?.('#touch button') || []) {
    const off = () => keys.delete(button.dataset.key);
    button.onpointerdown = e => { e.preventDefault(); Sound.unlock(); keys.add(button.dataset.key); keys.add('TouchGas'); };
    button.onpointerup = button.onpointercancel = button.onpointerleave = off;
  }
  $('mute').onclick = () => { Sound.unlock(); setMuted(!muted); $('mute').blur(); };
  $('pause').onclick = () => { $('pause').blur(); if (settingsPanel.isOpen) resume(); else pause(); };

  for (const bus of Object.keys(settings.mix)) Sound.setMix(bus, settings.mix[bus]);
  quality();
  resize();
  setMuted(muted);
  if (context) setContext(context);
  toLobby();
  host.requestAnimationFrame(frame);
  post('ready');
})();
