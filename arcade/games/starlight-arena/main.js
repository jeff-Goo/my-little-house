/* 「砂城 · 星光行动」 entry: renderer, 64 Hz loop, the three modes, input, and the messages to the room. */
(() => {
  'use strict';
  const GAME = 'starlight-arena', STORE = 'arcade.starlight-arena.range.v1';
  const framed = window.parent && window.parent !== window;
  const post = (type, extra) => window.parent.postMessage({ v: 1, type, game: GAME, ...extra }, '*');
  const notice = text => {
    const n = document.createElement('p');
    n.className = 'boot';
    n.textContent = text;
    document.getElementById('app')?.appendChild(n);
    return n;
  };
  if (!globalThis.THREE) {
    notice('砂城暂时打不开：3D 引擎没有载入。');
    post('ready');
    return;
  }

  const THREE = globalThis.THREE, Tune = globalThis.ArenaTune, Sim = globalThis.ArenaSim, Range = globalThis.ArenaRange,
    Audio3 = globalThis.ArenaAudio, Map3 = globalThis.ArenaMap;
  const { RAD, MOVE, WEAPONS, ORDER, NADES, SCOPE, LOOK } = Tune;
  // Listen from the first script turn: the room's init can arrive before the world is built.
  let init = null, early = null, onRoom = d => { if (d.type === 'init' && d.game === GAME) init = d; else if (d.type === 'net_ctx') early = d.net; };
  window.addEventListener('message', e => {
    const d = e.data;
    if (e.source === window.parent && d && d.v === 1) onRoom(d);
  });

  // Up for one frame only: the lobby opens at once and the map is built behind it.
  const loading = notice('正在进入大厅…');
  const nextFrame = fn => requestAnimationFrame(() => setTimeout(fn, 0));

  function boot() {
    const canvas = document.getElementById('view');
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); }
    catch { loading.textContent = '这台设备没有可用的 3D 画面（WebGL）。'; post('ready'); return; }
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = false;                 // shadows are baked into the floor and walls
    renderer.autoClear = false;
    renderer.info.autoReset = false;                    // count both passes
    run(canvas, renderer);
  }

  function run(canvas, renderer) {
    const cap = Math.min(1.5, window.devicePixelRatio || 1);
    const ladder = [cap, ...[1.15, 1].filter(v => v < cap)];
    const pace = { rung: 0, sum: 0, count: 0, cooldown: 90, fast: 0, avg: 16 };
    renderer.setPixelRatio(cap);
    const camera = new THREE.PerspectiveCamera(SCOPE.fov[0], 1, .05, 320);
    camera.rotation.order = 'YXZ';
    const gunScene = new THREE.Scene(), gunCamera = new THREE.PerspectiveCamera(54, 1, .01, 8);
    // Built by the pre-cache behind the lobby.
    let world3 = null, viewmodel = null, fx = null, operators = null;
    const Lobby = globalThis.ArenaLobby, Maps = globalThis.ArenaMaps, stage = Lobby.stage(THREE);
    const hudRoot = document.getElementById('hud');

    // ------------------------------------------------ settings
    const settings = { sens: 1, volume: .9, best: null, mode: 'defuse', side: 'auto', tier: 'veteran', fixedNorth: false, map: 'sandtown', backfill: true, skin: 0, show: 'ak',
      scopeSens: 1, mix: { guns: 1, steps: 1, world: 1, ui: 1 },
      cross: { color: '#5cff8f', size: 6, thick: 2, gap: 3, outline: true, dot: false, still: false } };
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (saved) Object.assign(settings, saved, { cross: { ...settings.cross, ...saved.cross }, mix: { ...settings.mix, ...saved.mix } });
    } catch {}
    if (!Maps.playable(settings.map)) settings.map = Maps.DEFAULT;
    const save = () => {
      Audio3.setVolume(settings.volume);
      for (const bus of Audio3.BUSES) Audio3.setMix(bus, settings.mix[bus]);
      try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch {}
    };
    save();

    // ------------------------------------------------ state
    const rangeWorld = Sim.createWorld((Date.now() & 0xffff) + 1), rangePlayer = Sim.createPlayer(6, 32, 0, 'ak'), range = Range.create();
    let world = rangeWorld, player = rangePlayer, match = null, session = null;       // session: 'range' | 'match' | null
    const keys = new Set(), pending = [];
    let time = 1, acc = 0, lastFrame = performance.now(), playing = false, selecting = false, buying = false, muted = false,
      reduced = false, held = false, fov = SCOPE.fov[0], lookX = 0, lookY = 0, stepFoot = 0, spectate = null, sightAt = 0,
      boughtNow = [], boughtBefore = [];
    const sight = new Map();
    const clockNow = () => match ? match.t : time;
    const now = () => clockNow() + acc + Math.min(.05, Math.max(0, (performance.now() - lastFrame) / 1000));
    const alpha = () => Math.min(1, (acc + (performance.now() - lastFrame) / 1000) / MOVE.TICK);
    const later = (at, run) => pending.push({ at, run });
    const input = () => {
      const has = (...c) => c.some(k => keys.has(k));
      return { f: has('KeyW'), b: has('KeyS'), l: has('KeyA'), r: has('KeyD'), walk: has('ShiftLeft', 'ShiftRight'),
        crouch: has('KeyC', 'ControlLeft', 'ControlRight'), jump: has('Space'), use: has('KeyE') };
    };

    let pendingMode = null, settingsOpen = false, shopFreed = false, dragging = false;
    const clockSeconds = () => performance.now() / 1000;
    const guest = () => !!match?.shadow;
    const online = () => !!match && (match.shadow || match === net.match && net.role === 'host');

    const net = globalThis.ArenaNet.create({
      post: (payload, to) => post('table_send', to ? { to, payload } : { payload }),
      now: clockSeconds,
      on: {
        lobby: () => syncLobby(),
        start(shadow, me) { joinShadow(shadow, me); },
        end() { toMenu(false); },
        hostLost() {
          pointer.release();
          playing = false;
          hud.show(null);
          lobby.endBriefing();
          if (!match?.shadow) return;
          lobby.notice('主机已离开', [['继续打人机', () => {
            const solo = net.continueSolo();
            if (!solo) return toMenu(false);
            matchHud.chatLine('系统', '主机已离开，电脑接手');
            pointer.request();
          }], ['返回大厅', () => toMenu(false)]]);
        },
      },
    });

    const hud = globalThis.ArenaHud.create(hudRoot, settings, {
      resume, station: id => { if (session !== 'range') return; goStation(id); resume(); },
      pick: id => { equip(id); toggleSelector(false); }, save, exit, menu: () => toMenu(),
      closeSettings() { settingsOpen = false; hud.show(null); lobby.show(true); },
      mute: () => toggleMute(),
      // A real sound from the strip that was just moved.
      sample(bus) {
        Audio3.unlock();
        Audio3.play({ master: 'ak-shot', guns: 'deagle-shot', steps: 'step-stone-1', world: 'he-boom', ui: 'buy-click' }[bus]);
      },
    });
    const matchHud = globalThis.ArenaMatchHud.create(hudRoot, {
      buy: buyItem, exit, menu: () => toMenu(), closeShop: () => toggleShop(false, true),
      again() {
        if (guest()) return;                              // the host decides when the next one starts
        startSession(settings.mode);
        resume();
      },
      say: text => net.chat(text),
      typing(open) { if (open) { keys.clear(); releaseTriggers(); } },
    });
    const lobby = Lobby.create(hudRoot, {
      pick(key, value) {
        Audio3.unlock();
        settings[key] = value;
        save();
        net.setSettings({ map: settings.map, mode: settings.mode, tier: settings.tier, backfill: settings.backfill });
        net.setSelf({ side: settings.side, skin: settings.skin });
        syncLobby();
      },
      deploy: () => deploy(net.role === 'guest' ? 'defuse' : settings.mode),
      warmup: () => deploy('range'),
      mute: () => toggleMute(),
      settings() { Audio3.unlock(); settingsOpen = true; lobby.show(false); hud.show('settings', settings.mode === 'range' ? 'range' : 'match'); },
      exit,
    });
    function syncLobby() { lobby.sync(settings, net.state()); }
    function setMuted(value) {
      muted = value;
      Audio3.setMuted(muted);
      lobby.sound(muted);
      hud.sound(muted);
    }
    function toggleMute() {
      Audio3.unlock();
      setMuted(!muted);
      if (playing) hud.say(now(), muted ? '已静音' : '声音开启');
    }

    // ------------------------------------------------ pre-cache: only the chosen map, in small bites
    function* prepare() {
      const build = globalThis.ArenaScene.stages(THREE);
      for (;;) {
        const step = build.next();
        if (step.done) { world3 = step.value; break; }
        yield [step.value[0] * .7, step.value[1]];
      }
      viewmodel = globalThis.ArenaViewmodel.create(THREE, gunScene);
      yield [.74, '装配武器'];
      fx = globalThis.ArenaFx.create(THREE, world3.scene, world3.textures.atlas);
      yield [.76, '装配特效'];
      operators = globalThis.ArenaOperators.create(THREE, world3.scene, world3.sunAt);
      yield [.79, '集结队员'];
      // No sound yet: recordings decode after the first click or key (Audio3.unlock), not while loading.
      yield [.80, '载入音效'];
      // Upload geometry and compile shaders into one pixel, a mesh at a time.
      const meshes = [];
      world3.scene.traverse(o => { if ((o.isMesh || o.isPoints) && !o.isInstancedMesh) meshes.push([o, o.visible, o.frustumCulled]); });
      for (let i = 0; i < meshes.length; i++) {
        meshes.forEach(([o], k) => { o.visible = k === i; o.frustumCulled = false; });
        tiny(() => renderer.render(world3.scene, camera));
        meshes.forEach(([o, seen, culled]) => { o.visible = seen; o.frustumCulled = culled; });
        yield [.80 + .13 * i / meshes.length, '编译着色器'];
      }
      tiny(() => viewmodel.prewarm(() => renderer.render(gunScene, gunCamera)));
      yield [.95, '擦亮武器'];
      tiny(() => operators.prewarm(() => renderer.render(world3.scene, camera)));
      yield [.97, '队员就位'];
      const cloud = [{ born: -5, end: 99, holes: [], spheres: [{ x: 0, y: 1, z: 26, r: 1.6 }] }];
      camera.position.set(0, 1.63, 30);
      camera.updateMatrixWorld();
      fx.smoke(cloud, 0, camera, () => 1);
      tiny(() => renderer.render(world3.scene, camera));
      fx.smoke([], 0, camera, () => 0);
    }
    function tiny(draw) {
      renderer.setViewport?.(0, 0, 1, 1);
      draw();
      renderer.setViewport?.(0, 0, Math.max(1, window.innerWidth), Math.max(1, window.innerHeight));
    }
    const cache = Lobby.slicer(prepare(), () => performance.now());

    function equip(id) {
      if (!WEAPONS[id]) return false;
      const done = guest() ? net.controls.equip(id) : match ? match.equip(player, id) : Sim.switchTo(world, player, id, now());
      if (done) viewmodel.inspect(-9);
      return done;
    }
    function clearEffects() {
      pending.length = 0;
      sight.clear();
      fx?.clear();
      operators?.reset();
      matchHud.reset();
    }
    function goStation(id) {
      const t = now();
      pending.length = 0;
      fx.clear();
      if (Range.enter(range, world, player, id, t)) { Audio3.play('station-on'); hud.say(t, Range.STATIONS[id].zh); }
    }
    function enterScene() {
      lobby.show(false);
      lobby.notice(null);
      settingsOpen = false;
      endDrag();
      hudRoot.className = '';
    }
    function startSession(mode) {
      if (!cache.state.done) cache.pump(Infinity);
      lobby.endBriefing();
      pendingMode = null;
      toggleSelector(false);
      toggleShop(false);
      clearEffects();
      enterScene();
      spectate = null; held = false; acc = 0; boughtNow = []; boughtBefore = [];
      if (mode === 'range') {
        session = 'range'; match = null; world = rangeWorld; player = rangePlayer;
        matchHud.show(false);
        goStation('free');
        return;
      }
      session = 'match';
      if (net.role === 'host') match = net.hostStart();
      else {
        const seed = ((Date.now() & 0x7fffff) ^ 0x2b1d) + 1;
        match = globalThis.ArenaMatch.create({ mode, seed, side: settings.side === 'auto' ? undefined : settings.side, tier: settings.tier });
        match.actors[0].skin = settings.skin;
        globalThis.ArenaBots.create(match, { seed: seed + 17 });
        match.start();
      }
      world = match.world; player = match.actors[0];
      matchHud.show(true);
    }
    // A guest: the host started (or we joined late).
    function joinShadow(shadow, me) {
      if (!cache.state.done) lobby.startBriefing({ map: net.state().settings.map, mode: shadow.mode, side: me.side, at: clockSeconds() });
      clearEffects();
      enterScene();
      hud.show(null);
      session = 'match'; match = shadow; world = shadow.world; player = me;
      spectate = null; held = false; acc = 0; boughtNow = []; boughtBefore = [];
      matchHud.show(true);
      if (cache.state.done) showPause();
    }
    // The lobby's buttons: start the briefing, or (as a guest) ready up.
    function deploy(mode) {
      if (lobby.briefing) return;
      Audio3.unlock();
      if (net.role === 'guest' && mode !== 'range') {
        const state = net.state();
        if (state.running) net.rejoin();
        else net.setSelf({ ready: !state.roster.find(r => r.peerId === state.self)?.ready });
        syncLobby();
        return;
      }
      // Ask for the mouse now, while this is still the player's own click.
      pendingMode = mode;
      pointer.request();
      lobby.show(false);
      lobby.startBriefing({ map: settings.map, mode, side: settings.side, at: clockSeconds() });
    }
    function toMenu(tell = true) {
      if (tell && (match && (match.shadow || match === net.match))) net.endMatch();
      session = null; match = null; playing = false; buying = false; shopFreed = false; pendingMode = null;
      world = rangeWorld; player = rangePlayer;
      pointer.release();
      clearEffects();
      lobby.endBriefing();
      lobby.notice(null);
      matchHud.show(false);
      toggleSelector(false);
      hud.show(null);
      hudRoot.className = 'inlobby';
      settingsOpen = false;
      endDrag();
      lobby.show(true);
      syncLobby();
    }
    function toggleSelector(open) { selecting = open; hud.select(open); }
    // Opening the shop frees the mouse so the cards can be clicked; `gesture` allows taking it back.
    function toggleShop(open, gesture = false) {
      if (open && !(match && match.canBuy(player))) { if (match) hud.say(now(), '现在不能购买'); open = false; }
      if (open === buying) return;
      buying = open;
      if (open && pointer.locked && pointer.mode !== 'drag') { shopFreed = true; releaseTriggers(); pointer.release(); }
      else if (!open && shopFreed) {
        shopFreed = false;
        if (gesture) pointer.request();
      }
    }
    function buyItem(id) {
      if (!match) return;
      const why = match.refusal(player, id);
      if (why) { hud.say(now(), why); Audio3.play('dry-fire'); return; }
      if (guest() ? net.controls.buy(id) : match.buy(player, id)) boughtNow.push(id);
    }
    function resume(gentle = false) {
      Audio3.unlock();
      if (!session) return deploy(net.role === 'guest' ? 'defuse' : settings.mode);
      pointer.request(gentle);
      // A browser refuses the mouse for about a second after Esc: say what to do and stay on the card.
      if (!pointer.locked && pointer.mode === 'browser') hud.waiting();
    }
    const showPause = () => hud.show('pause', session === 'range' ? 'range' : 'match', online());
    function releaseTriggers() {
      held = false;
      if (!match) return;
      if (guest()) return net.controls.release();
      player.cook = null;                               // a primed grenade goes back on the belt
      match.trigger(player, false);
      match.alt(player, false);
      player.input = { ...player.input, f: false, b: false, l: false, r: false, jump: false, use: false };
    }
    function pause() {
      playing = false;
      releaseTriggers();
      keys.clear();
      toggleSelector(false);
      toggleShop(false);
      if (!session) return;                             // the lobby and the briefing need no card
      if (match?.phase === 'over') hud.show(null);
      else showPause();
    }
    // The house asks "really leave?" first and answers with `exit_ok`; until then the match goes on.
    let sure = !framed;
    function exit() {
      if (!sure) { pointer.release(); post('exit'); return; }
      net.leave();
      pointer.release();
      if (framed) post('exit');
      else location.href = '../../index.html';
    }

    // ------------------------------------------------ pointer
    const teammates = () => match.actors.filter(a => a.team === player.team && a.alive && a !== player);
    const phase = () => lobby.briefing ? 'briefing' : !session ? 'lobby' : match?.phase === 'over' ? 'over' : 'play';
    // Only a click into a running game may take the mouse: never the lobby, a card or the shop.
    const allowLock = () => phase() === 'play' && playing && !settingsOpen && !buying && !selecting;
    const pointer = globalThis.ArenaPointer.create(canvas, {
      allowLock,
      lock(locked) {
        // The shop let go of the mouse on purpose: the match carries on underneath.
        if (!locked) return buying && shopFreed ? undefined : pause();
        Audio3.unlock();
        // A late answer to a deploy that was since called off.
        if (!session && !pendingMode && !lobby.briefing) { pointer.release(); return; }
        playing = true;
        hud.show(null);
        canvas.focus?.();
      },
      move(dx, dy) {
        if (!playing || (match && !player.alive)) return;
        const zoom = player.scope ? Math.tan(fov / 2 * RAD) / Math.tan(37 * RAD) * settings.scopeSens : 1;
        const k = LOOK.degPerPx * LOOK.sens * settings.sens * zoom * RAD;
        player.yaw -= dx * k;
        player.pitch = Math.max(-89 * RAD, Math.min(89 * RAD, player.pitch - dy * k));
        lookX += dx; lookY += dy;
      },
      button(b, down) {
        if (match) {
          if (!player.alive) {
            const list = teammates();
            if (down && b === 0 && list.length) spectate = list[(list.indexOf(spectate) + 1) % list.length];
            return;
          }
          if (down && (!playing || buying)) return;
          if (down) viewmodel.inspect(-9);
          const hands = guest() ? net.controls : match;
          if (b === 0) guest() ? hands.trigger(down, alpha()) : hands.trigger(player, down, alpha(), now());
          else if (b === 2) guest() ? hands.alt(down, alpha()) : hands.alt(player, down, alpha(), now());
          return;
        }
        if (!session || lobby.briefing) return;
        if (b === 0) {
          held = down && playing;
          if (held && !selecting) { viewmodel.inspect(-9); Sim.press(world, player, now(), alpha()); }
        } else if (b === 2 && down && playing && !selecting) Sim.secondary(world, player, now(), alpha());
      },
      wheel(d) {
        if (!playing) return;
        const list = [player.primary, player.pistol, 'knife', ...(match ? NADES.filter(id => player.nades[id]) : [])].filter(Boolean);
        const at = Math.max(0, list.indexOf(player.weapon));
        equip(list[(at + d + list.length) % list.length]);
      },
    });

    // ------------------------------------------------ keyboard
    const cycle = list => list[(list.indexOf(player.weapon) + 1) % list.length];
    function matchKey(code, digit) {
      if (code === 'KeyT' && online()) { releaseTriggers(); matchHud.chat(true); return; }
      if (buying) {
        if (code === 'KeyB') toggleShop(false, true);
        else if (digit) { const id = matchHud.shopKey(+digit); if (id) buyItem(id); }
        else if (code === 'KeyR') for (const id of boughtBefore.length ? boughtBefore : boughtNow.slice()) buyItem(id);
        if (code === 'KeyB' || digit || code === 'KeyR') return;
      }
      if (code === 'KeyB') return toggleShop(true);
      if (!player.alive) return;
      const nades = NADES.filter(id => player.nades[id]);
      if (digit === '1' && player.primary) equip(player.primary);
      else if (digit === '2' && player.pistol) equip(player.pistol);
      else if (digit === '3') equip('knife');
      else if (digit === '4' && nades.length) equip(WEAPONS[player.weapon].kind === 'nade' ? cycle(nades) : nades[0]);
      else if (code === 'KeyQ') equip(player.last);
      else if (code === 'KeyR') { if (guest()) net.controls.reload(); else match.reload(player); viewmodel.inspect(-9); }
      else if (code === 'KeyF') { if (!player.reload && !player.scope) viewmodel.inspect(now()); }
      else if (code === 'KeyG') { if (guest()) net.controls.drop(); else match.drop(player); }
      else if (code === 'KeyE') { if (guest()) net.controls.swap(); else match.swapNearest(player); }
    }
    function rangeKey(code, digit) {
      if (selecting && digit) { if (ORDER[digit - 1]) { equip(ORDER[digit - 1]); toggleSelector(false); } return; }
      if (digit === '1') equip(WEAPONS[player.weapon].slot === 1 ? cycle(['ak', 'm4', 'awp']) : player.primary);
      else if (digit === '2') equip(WEAPONS[player.weapon].slot === 2 ? cycle(['usp', 'deagle', 'glock']) : player.pistol);
      else if (digit === '3') equip('knife');
      else if (digit === '4') equip('awp');
      else if (digit >= '5') goStation(Object.values(Range.STATIONS).find(s => s.key === digit)?.id);
      else if (code === 'KeyQ') equip(player.last);
      else if (code === 'KeyR') { if (Sim.startReload(world, player, now())) viewmodel.inspect(-9); }
      else if (code === 'KeyF') { if (!player.reload && !player.scope) viewmodel.inspect(now()); }
      else if (code === 'KeyB') toggleSelector(!selecting);
      else if (code === 'KeyE') {
        const near = Object.values(Range.STATIONS).find(s => Math.hypot(player.x - s.x, player.z - s.z) < 1.6);
        goStation(range.station === 'aim' && range.aim.done ? 'aim' : near ? near.id : range.station);
      }
    }
    function onKey(e) {
      Audio3.unlock();
      const code = e.code, digit = /^(Digit|Numpad)([1-9])$/.exec(code)?.[2];
      if (e.target?.type === 'number' && code !== 'Escape') return;     // typing a sensitivity
      if (code === 'Tab' || code === 'Space' || (code.startsWith('Arrow') && e.target?.tagName !== 'INPUT') || (e.ctrlKey && playing)) e.preventDefault();
      if (code === 'Tab') keys.add(code);
      if (code === 'Escape') {
        e.preventDefault();
        if (e.repeat) return;
        if (lobby.briefing && !session) { pointer.release(); lobby.endBriefing(); pendingMode = null; lobby.show(true); return; }
        if (settingsOpen) { settingsOpen = false; hud.show(null); lobby.show(true); return; }
        if (selecting) return toggleSelector(false);
        if (buying) return toggleShop(false);
        if (playing) return pointer.locked ? pointer.release() : pause();
        // The Esc that freed the mouse must not also resume or leave the game.
        if (performance.now() - pointer.unlockedAt <= 350) return;
        if (phase() === 'play') return resume(true);
        exit();
        return;
      }
      if (code === 'KeyM') { if (!e.repeat) toggleMute(); return; }     // lobby, pause card and in play
      if (!playing || !session || lobby.briefing) {
        if (!session && digit && digit <= 3 && net.role !== 'guest') {
          settings.mode = ['defuse', 'tdm', 'range'][digit - 1];
          save();
          net.setSettings({ mode: settings.mode });
          syncLobby();
        }
        if ((code === 'Enter' || code === 'NumpadEnter') && !e.repeat && match?.phase !== 'over' && !settingsOpen) { e.preventDefault(); resume(); }
        return;
      }
      if ((code === 'Enter' || code === 'NumpadEnter') && pointer.mode === 'drag') { if (!e.repeat) pointer.button(0, true); return; }
      keys.add(code);
      if (e.repeat) return;
      if (match) matchKey(code, digit);
      else rangeKey(code, digit);
    }
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', () => Audio3.unlock(), true);   // any click or tap, wherever it lands
    window.addEventListener('keyup', e => {
      keys.delete(e.code);
      if ((e.code === 'Enter' || e.code === 'NumpadEnter') && pointer.mode === 'drag') pointer.button(0, false);
    });
    window.addEventListener('blur', () => {
      keys.clear();
      pointer.releaseAll();
      // In the app the room's window can take focus while the native lock is still ours.
      if (playing && pointer.mode !== 'native') pointer.release();
    });
    function useRoom(ctx) {
      const was = net.role;
      net.setContext(ctx);
      if (net.role !== was || was === 'solo') {
        net.setSettings({ map: settings.map, mode: settings.mode, tier: settings.tier, backfill: settings.backfill });
        net.setSelf({ side: settings.side, skin: settings.skin });
      }
      syncLobby();
    }
    // Drag the operator round in the lobby; click back into a match that let go of the mouse.
    function endDrag() { dragging = false; canvas.style.cursor = session ? '' : 'grab'; }
    canvas.addEventListener('mousedown', () => {
      if (!session) { dragging = true; canvas.style.cursor = 'grabbing'; }
      else if (!pointer.locked && pointer.mode !== 'native' && allowLock()) pointer.request();
    });
    window.addEventListener('mouseup', endDrag);
    window.addEventListener('blur', endDrag);
    window.addEventListener('mousemove', e => {
      if (!dragging || session) return;
      if (e.buttons === 0) return endDrag();           // let go outside the window
      stage.turn(e.movementX || 0);
    });
    onRoom = d => {
      if (d.type === 'init' && d.game === GAME) {
        reduced = !!d.reducedMotion;
        setMuted(!!d.muted);
        pointer.query();
        useRoom(d.net || null);
      } else if (d.type === 'exit_ok') { sure = true; exit(); }
      else if (d.type === 'net_ctx') { useRoom(d.net); }
      else if (d.type === 'table_recv') net.receive(d.msg);
      else if (typeof d.type === 'string' && d.type.startsWith('pointer_')) {
        // Native clicks arrive as messages, so no DOM gesture ever wakes the sound for them.
        if (d.type === 'pointer_button' && d.down) Audio3.unlock();
        pointer.message(d);
      }
    };

    // ------------------------------------------------ what happened this frame
    const muzzle = new THREE.Vector3(), port = new THREE.Vector3(), right = new THREE.Vector3(), projected = new THREE.Vector3();
    const SOUND = { ak: 'ak-shot', m4: 'm4-shot', awp: 'awp-shot', deagle: 'deagle-shot', usp: 'usp-shot', glock: 'pistol-shot' };
    let view = player;
    // A point drawn by the 54° gun camera, moved to where the world camera shows it on the same pixel.
    function toWorld(v) {
      const k = Math.tan(camera.fov / 2 * RAD) / Math.tan(27 * RAD);
      v.x *= k; v.y *= k;
      return camera.localToWorld(v);
    }
    // Positional options for a sound made by someone else.
    function from(a, volume = 1) {
      const at = [a.x, a.y + 1.3, a.z];
      return { at, volume, occluded: !Map3.visible(Sim.eyeAt(view), at) };
    }
    const soundOf = (a, name, volume = 1, rate) => Audio3.play(name, { ...(a === view ? { volume } : from(a, volume)), ...(rate && { rate }) });
    // The floor is sandstone; the spawns and the long are drifted over with sand, and only a crate lifts you off it.
    const SAND = new Set(['T_SPAWN', 'CT_SPAWN', 'A_LONG']);
    function surfaceOf(a) {
      const r = Map3.rectAt(a.x, a.z);
      if (!r) return 'stone';
      if (a.onGround !== false && a.y - Map3.slopeY(r, a.x, a.z) > .5) return 'wood';
      return SAND.has(r.id) ? 'sand' : 'stone';
    }
    function footfall(a, volume) {
      const surface = surfaceOf(a), odd = (stepFoot ^= 1);
      // One recording for sand and wood: the two feet differ a little in pitch and weight.
      const stone = surface === 'stone';
      soundOf(a, Audio3.stepName(surface, odd), stone ? volume : volume * (odd ? 1.08 : .92), stone ? undefined : odd ? 1.05 : .95);
    }

    function onShot(shot, t) {
      const w = WEAPONS[shot.weapon], by = shot.by || player, mine = by === view;
      camera.updateMatrixWorld();
      if (mine) {
        viewmodel.fire(t, shot.weapon);
        Audio3.play(SOUND[shot.weapon]);
        if (player.scope || fov < 40) muzzle.set(0, -.12, -.6);
        else viewmodel.anchor(muzzle, 'muzzle');
        toWorld(muzzle);
      } else {
        operators.shot(by.id, t);
        operators.muzzle(by.id, muzzle);
        Audio3.play(SOUND[shot.weapon], from(by, w.silenced ? .55 : 1));
      }
      fx.shot(shot, muzzle);
      if (mine && shot.weapon !== 'awp') {
        toWorld(viewmodel.anchor(port, 'eject'));
        fx.shell(port, right.set(1, 0, 0).applyQuaternion(camera.quaternion));
        later(t + .42, () => Audio3.play('shell-drop'));
      }
      if (shot.hit) {
        const head = shot.hit.zone === 'head';
        if (match) operators.flinch(shot.hit.target.id, shot.hit.zone, t);
        if (by === player) {
          hud.hit(t, head);
          Audio3.play(head ? 'headshot-dink' : 'body-hit', { volume: head ? 1 : .7 });
          Audio3.play('hit-tick', { volume: .6 });
        } else if (shot.hit.target === player) Audio3.play('body-hit', { volume: .9 });
        else soundOf(shot.hit.target, head ? 'headshot-dink' : 'body-hit', .6);
      } else if (shot.wall) Audio3.play('ricochet', { at: shot.end, volume: .35 });
      if (!match) Range.onShot(range, shot);
    }

    const yawTo = (a, b) => Math.atan2(-(b.x - a.x), -(b.z - a.z));
    function handle(e, t) {
      const by = e.by;
      if (e.type === 'shot') onShot(e, t);
      else if (e.type === 'stab') {
        if (by && by !== view) { soundOf(by, 'knife-swing'); return; }
        viewmodel.slash(t, e.heavy);
        Audio3.play('knife-swing');
        if (e.hit) { hud.hit(t, false); later(t + (e.heavy ? .26 : .08), () => Audio3.play('knife-hit')); }
      } else if (e.type === 'kill') { if (!match) { hud.kill(t); Audio3.play('kill-thump'); } }
      else if (e.type === 'reload') {
        const who = by || player, w = WEAPONS[e.weapon], still = () => who.reload && who.weapon === e.weapon;
        soundOf(who, 'mag-out', .8);
        later(t + w.lands - .05, () => still() && soundOf(who, 'mag-in', .8));
        if (who === view) later(t + w.lands + .3, () => still() && Audio3.play(w.slot === 2 ? 'slide-rack' : 'bolt-rack'));
      } else if (e.type === 'draw') {
        if ((by || player) !== view) return;
        Audio3.play('draw');
        if (WEAPONS[e.weapon].slot === 1) later(t + .35, () => Audio3.play('slide-rack', { volume: .6 }));
      } else if (e.type === 'bolt') { const who = by || player; later(t + .1, () => who.weapon === 'awp' && soundOf(who, 'awp-bolt')); }
      else if (e.type === 'scope') { if ((by || player) === view) { viewmodel.inspect(-9); Audio3.play('dry-fire', { volume: .6 }); } }
      else if (e.type === 'dry') soundOf(by || player, 'dry-fire');
      else if (e.type === 'step') footfall(by || player, (by || player) === view ? .32 : 1);
      else if (e.type === 'jump') footfall(by || player, .4);
      else if (e.type === 'land') soundOf(by || player, 'land', .6);
      else if (e.type === 'drill') {
        const r = e.result;
        if (!settings.best || r.score >= settings.best.score) settings.best = { score: r.score, text: `${r.medal} ${r.hits}/30 · ${r.ms} ms` };
        save();
        if (framed) post('score', { value: r.score });
        hud.say(t, r.medal);
        Audio3.play('round-win');
      }
      // ---- match only
      else if (e.type === 'throw') {
        soundOf(by, 'nade-pin', .7); soundOf(by, 'nade-throw');
        if (by === view) viewmodel.toss(t);
      } else if (e.type === 'bounce') Audio3.play('nade-bounce', { at: [e.x, e.y, e.z] });
      else if (e.type === 'boom') {
        const at = [e.x, e.y + .3, e.z];
        if (e.kind === 'flash') Audio3.play('flash-bang', { at });
        else if (e.kind === 'smoke') Audio3.play('smoke-hiss', { at });
        else { Audio3.play('he-boom', { at, volume: 1.4 }); fx.blast(e.x, e.y, e.z); }
      } else if (e.type === 'blind') { if (e.target === view) Audio3.deafen(e.seconds); }
      else if (e.type === 'hurt') {
        if (e.target === player) matchHud.hurt(t, yawTo(player, e.by));
      } else if (e.type === 'death') {
        const q = e.target;
        fx.burst(q.x, q.y + 1.2, q.z);
        matchHud.kill(t, e, player);
        if (e.by === player) { hud.kill(t); Audio3.play('kill-thump'); }
        if (q === player) { matchHud.death(t, player, match.actors, e); toggleShop(false); spectate = null; }
      } else if (e.type === 'round') {
        clearEffects();
        spectate = null;
        boughtBefore = boughtNow.length ? boughtNow : boughtBefore; boughtNow = [];
        matchHud.announce(t, `第 ${e.round} 回合`, player.side === 'CT' ? '防守包点' : '安放 C4', '', 2.2);
        Audio3.play('round-start');
      } else if (e.type === 'live') { hud.say(t, '行动开始'); toggleShop(buying && match.canBuy(player)); }
      else if (e.type === 'swap') matchHud.announce(t, '攻守互换', '经济与装备重置', '', 2.5);
      else if (e.type === 'round_end') {
        matchHud.roundEnd(t, e);
        Audio3.play(e.team === player.team ? 'round-win' : 'round-lose');
      } else if (e.type === 'match_end') {
        const value = match.townScore(player);
        if (framed) post('score', { value });
        toggleShop(false);
        releaseTriggers();
        playing = false;
        pointer.release();
        hud.show(null);
      } else if (e.type === 'beep') {
        operators.blink(t);
        Audio3.play('c4-beep', { at: [e.x, e.y + .2, e.z], volume: 1.6 });
      } else if (e.type === 'bomb_warning') { Audio3.play('c4-warn'); hud.say(t, '还剩 10 秒！'); }
      else if (e.type === 'planting') Audio3.play('c4-plant', from(by));
      else if (e.type === 'planted') matchHud.announce(t, 'C4 已安放', `${e.site} 包点 · 40 秒`, '', 2.5);
      else if (e.type === 'defusing') Audio3.play('c4-disarm', from(by));
      else if (e.type === 'defused') { Audio3.play('c4-disarm'); hud.say(t, `${by.name} 拆除了 C4`); }
      else if (e.type === 'explode') { fx.blast(e.x, e.y, e.z, true); Audio3.play('c4-boom'); }
      else if (e.type === 'buy') { if (by === player) Audio3.play('buy-click'); }
      else if (e.type === 'chat') matchHud.chatLine(e.name, e.text);
      else if (e.type === 'bomb_dropped') { if (player.side === 'T') hud.say(t, 'C4 掉落'); }
      else if (e.type === 'bomb_taken') { if (by === player) hud.say(t, '你拿到了 C4'); }
    }
    function events(t) {
      // The range reads the sim's queue; a match has already sorted it into match.out.
      const list = match ? match.out : world.events;
      for (const e of list.splice(0)) handle(e, t);
    }

    // ------------------------------------------------ frame
    function resize() {
      const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
      renderer.setSize(w, h, false);
      camera.aspect = gunCamera.aspect = w / h;
      stage.resize(w, h);
      camera.updateProjectionMatrix(); gunCamera.updateProjectionMatrix();
    }
    window.addEventListener('resize', resize);
    resize();

    function govern(ms) {
      if (ms > 100 || pace.cooldown-- > 0) return;
      pace.sum += ms; pace.count++;
      if (pace.count < 30) return;
      pace.avg = pace.sum / pace.count; pace.sum = pace.count = 0;
      if (pace.avg > 18.5 && pace.rung < ladder.length - 1) pace.rung++;
      else if (pace.avg < 16.9 && pace.rung > 0 && ++pace.fast > 8) pace.rung--;
      else return;
      pace.fast = 0; pace.cooldown = 120;
      renderer.setPixelRatio(ladder[pace.rung]);
      resize();
    }
    function render() {
      renderer.info.reset();
      renderer.clear();
      if (!session) { renderer.render(stage.scene, stage.camera); return; }
      renderer.render(world3.scene, camera);
      renderer.clearDepth();
      renderer.render(gunScene, gunCamera);
    }
    // Names over teammates in sight, and over the enemy under the crosshair. Smoke hides both.
    function nameTags(t) {
      const list = [];
      if (t >= sightAt) {
        sightAt = t + .125;
        for (const a of match.actors) sight.set(a.id, a !== view && a.alive && (a.team === player.team || match.inView(view, a, 4)) && match.sees(view, a));
      }
      for (const a of match.actors) {
        if (!sight.get(a.id) || !a.alive || a === view) continue;
        projected.set(a.x, Sim.headCentre(a) + .38, a.z).project(camera);
        if (projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) continue;
        list.push({ x: (projected.x + 1) / 2 * window.innerWidth, y: (1 - projected.y) / 2 * window.innerHeight, name: a.name, enemy: a.team !== player.team });
      }
      return list.slice(0, 9);
    }

    // The simulation. Online it runs on even while our own mouse is free: the others are still playing.
    function advance(dt) {
      if (!session || !(playing || online())) return;
      acc = Math.min(.25, acc + dt);
      const free = playing && !lobby.briefing && !matchHud.chatting;
      const keysNow = free ? input() : { f: false, b: false, l: false, r: false, walk: false, crouch: false, jump: false, use: false };
      while (acc >= MOVE.TICK) {
        if (match) {
          const mine = buying ? { ...keysNow, f: false, b: false, l: false, r: false, jump: false } : keysNow;
          if (guest()) net.localTick(mine, MOVE.TICK);
          else {
            player.input = mine;
            match.tick(MOVE.TICK);
            if (online()) net.hostTick();
          }
        } else {
          Sim.step(world, player, keysNow, time);
          Range.tick(range, world, player, keysNow, time);
          time += MOVE.TICK;
        }
        acc -= MOVE.TICK;
      }
    }
    // Animation frames stop in a hidden tab; a room full of friends must not.
    if (typeof setInterval === 'function') setInterval(() => {
      if (!document.hidden || net.role === 'solo') return;
      net.update();
      advance(.05);
      // Nobody is watching: keep only the latest happenings for when the tab comes back.
      if (match && match.out.length > 120) match.out.splice(0, match.out.length - 120);
    }, 50);

    function frame(stamp) {
      requestAnimationFrame(frame);
      const ms = stamp - lastFrame, dt = Math.min(.1, Math.max(0, ms / 1000));
      lastFrame = performance.now();
      if (cache.state.done) govern(ms);                  // building frames say nothing about the game's frame rate
      if (!cache.state.done) cache.pump(lobby.briefing ? 12 : 6);
      net.update();
      if (lobby.briefing && lobby.stepBriefing(clockSeconds(), cache.state)) {
        if (!session) startSession(pendingMode || settings.mode);
        if (!pointer.locked) showPause();
        else { playing = true; hud.show(null); }
      }
      if (!session) {
        Object.assign(stage.actor, { side: settings.side === 'T' ? 'T' : 'CT', skin: settings.skin, weapon: settings.show });
        stage.update(performance.now() / 1000, dt, reduced);
        lobby.ready(cache.state);
        render();
        return;
      }
      if (!cache.state.done) return;                     // a late guest, still under the briefing
      advance(dt);
      const t = clockNow() + acc, a = acc / MOVE.TICK;
      if (playing && !match) Sim.update(world, player, t, held && !selecting, a);
      for (let i = pending.length - 1; i >= 0; i--) if (t >= pending[i].at) pending.splice(i, 1)[0].run();
      if (buying && match && !match.canBuy(player)) toggleShop(false);

      // Whose eyes: ours, or after a moment on the floor a living teammate's.
      view = player;
      if (match && !player.alive && match.t - player.deadAt > 1.6) {
        const list = teammates();
        if (!list.includes(spectate)) spectate = list[0] || null;
        view = spectate || player;
      }
      const down = !view.alive;
      const eye = Sim.eyeAt(view, a), [vx, vy] = Sim.viewOffset(view, t);
      if (down) eye[1] = view.y + .55;
      camera.position.set(eye[0], eye[1], eye[2]);
      camera.rotation.set(view.pitch + vy * RAD, view.yaw - vx * RAD, down ? .5 : 0);
      const want = SCOPE.fov[view.scope];
      if (fov !== want) {
        const move = (SCOPE.fov[0] - SCOPE.fov[2]) * dt / SCOPE.raise;
        fov = fov < want ? Math.min(want, fov + move) : Math.max(want, fov - move);
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      camera.updateMatrixWorld();

      operators.update(t, dt, match ? { actors: match.actors, hidden: view.alive ? view : null, drops: match.drops, nades: world.nades, bomb: match.bomb }
        : { actors: [], hidden: null, drops: [], nades: [], bomb: null });
      events(t);                                     // shots are drawn in the frame that fired them

      const w = WEAPONS[view.weapon], speed = Math.hypot(view.vx, view.vz), r = view.reload, keysDown = input();
      viewmodel.update({
        weapon: view.weapon, t, dt, drawn: 1 - Math.max(0, view.drawUntil - t) / w.draw,
        reload: r ? Math.min(1, (t - r.start) / (r.end - r.start)) : null, lands: r ? (r.lands - r.start) / (r.end - r.start) : 0,
        bolt: view.weapon === 'awp' && t < view.boltUntil ? 1 - (view.boltUntil - t) / w.interval : null,
        speed, grounded: view.onGround, lookX, lookY, strafe: view === player ? (keysDown.r ? 1 : 0) - (keysDown.l ? 1 : 0) : 0,
        prime: view.cook ? (t - view.cook.at) / Tune.NADE.prime : 0, hidden: view.scope > 0 || !view.alive, reduced,
      });
      lookX = lookY = 0;
      world3.update(t, match ? [] : world.targets);
      fx.smoke(world.smokes, t, camera, Sim.smokeScale);
      fx.update(dt, camera);
      Audio3.listen(eye[0], eye[1], eye[2], view.yaw);

      const ammo = view.inv[view.weapon], nade = w.kind === 'nade';
      hud.update({
        t, weapon: view.weapon, mag: nade ? view.nades[view.weapon] : ammo.mag, reserve: ammo.reserve, hp: Math.max(0, view.hp), armor: view.armor,
        cone: Sim.cone(view, t), fov, height: window.innerHeight, level: view.scope, nade: !!match,
        moving: speed / w.speed + (view.onGround ? 0 : .6), slot: view.weapon === 'awp' && !match ? 3 : w.slot - 1,
        station: Range.STATIONS[range.station], range: match ? null : range, reloading: !!r, best: settings.best?.text,
        hint: pointer.mode === 'drag' ? '无法锁定鼠标：拖动转视角 · Enter 开火' : playing && !pointer.locked && !buying ? '点击画面继续瞄准' : '',
      });
      if (match) {
        matchHud.update({
          t, match, you: player, view, fixedNorth: settings.fixedNorth, reduced,
          fog: Sim.smokeAt(world, eye[0], eye[1], eye[2], t), tags: nameTags(t), buy: buying, board: keys.has('Tab'),
        });
      }
      render();
    }

    // Debug hooks for visual checks.
    window.ArenaDebug = Object.freeze({
      teleport(x, z, yaw = 0, pitch = 0) {
        Object.assign(player, { x, z, px: x, pz: z, y: Map3.floorY(x, z) ?? 0, yaw: yaw * RAD, pitch: pitch * RAD, vx: 0, vy: 0, vz: 0 });
        player.py = player.y;
      },
      view(spot) { if (session !== 'range') startSession('range'); playing = true; hud.show(null); if (spot) goStation(spot); },
      showLobby() { toMenu(); },
      // mode: 'defuse' | 'tdm' | 'range'.
      startMatch(mode = 'defuse') { startSession(mode); playing = true; hud.show(null); return match; },
      openBuy() { if (!match) this.startMatch('defuse'); toggleShop(true); return buying; },
      // A smoke thrown from where you stand, without cooking it.
      throwSmoke() {
        if (!match || guest()) return false;
        if (match.phase === 'freeze') this.advance(9);
        player.nades.smoke = 1;
        return match.throwNow(player, 'smoke', 'full');
      },
      precacheState: () => ({ map: settings.map, done: cache.state.done, progress: +cache.state.progress.toFixed(2), label: cache.state.label,
        slices: cache.state.slices, worstMs: +cache.state.worst.toFixed(1) }),
      // mode: 'defuse' | 'tdm'. Starts a match without pointer lock, for screenshots and benchmarks.
      play(mode = 'defuse') { startSession(mode); playing = true; hud.show(null); return match; },
      // Run a match forward without rendering (seconds).
      advance(seconds) { if (match) for (let i = 0; i < seconds / MOVE.TICK; i++) match.tick(MOVE.TICK); match && (match.out.length = 0); },
      nade(kind, x, z, y) { if (match) world.nades.push({ kind, x, y: y ?? (Map3.floorY(x, z) ?? 0) + .4, z, vx: 0, vy: 0, vz: 0, born: match.t, by: player, bounced: 0 }); },
      equip(id, instant = false) {
        if (match && !match.owns(player, id)) { if (NADES.includes(id)) player.nades[id] = 1; else if (WEAPONS[id].slot === 1) player.primary = id; else player.pistol = id; }
        equip(id);
        if (instant) { player.drawUntil = 0; player.reload = null; viewmodel.inspect(-9); }
      },
      scope(n) { player.scope = n; player.scopeAt = now() - 1; },
      inspect: () => viewmodel.inspect(now()),
      match: () => match,
      stats: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
        ms: +pace.avg.toFixed(1), pixelRatio: renderer.getPixelRatio() }),
    });

    loading.remove();
    hudRoot.className = 'inlobby';
    hud.show(null);
    lobby.show(true);
    if (init) onRoom(init);
    if (early) { net.setContext(early); }
    syncLobby();
    canvas.tabIndex = 0;
    requestAnimationFrame(frame);
    post('ready');
  }
  // One frame for the loading card to appear before the lobby is set up.
  if (typeof requestAnimationFrame === 'function') nextFrame(boot);
  else boot();
})();
