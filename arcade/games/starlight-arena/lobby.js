/* The pre-game lobby: a sunlit sandstone plinth with your operator on the live canvas, the squad and map panels,
   the tactical briefing, and the slicer that builds the selected map behind all of it. */
(() => {
  'use strict';
  const Maps = globalThis.ArenaMaps, { WEAPONS } = globalThis.ArenaTune;
  const MODES = Object.freeze([['defuse', '经典爆破 5v5'], ['tdm', '团队死斗'], ['range', '急停爆头靶场']]);
  const SIDES = Object.freeze([['CT', 'CT 防守'], ['T', 'T 进攻'], ['auto', '自动分配']]);
  const TIERS = Object.freeze([['rookie', '新兵'], ['veteran', '老练'], ['elite', '精英']]);
  const SHOWCASE = Object.freeze(['ak', 'm4', 'awp', 'deagle', 'usp', 'knife']);
  const TIPS = Object.freeze([
    '急停：松开移动键约 203 ms 才精准，反向轻点只要 78 ms。',
    'AK 前三发几乎直线向上，往下压鼠标；第八发起开始左右摆。',
    '烟雾挡得住视线和雷达；一颗手雷能在烟里炸开 2.5 秒的缺口。',
    '闪光弹背过身去，白屏时间会短很多。',
    '带着拆弹钳只要 5 秒；没有钳子要 10 秒。',
  ]);
  const MIN_BRIEFING = .6;

  function el(tag, cls, parent, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }

  /* Run a generator of work in small bites. Each pump takes another step only while less than half the
     budget is gone, so steps that keep to half the budget never overrun it. */
  function slicer(run, now) {
    const state = { done: false, progress: 0, label: '', slices: 0, worst: 0 };
    function pump(budget = 6) {
      if (state.done) return state;
      const start = now();
      do {
        const next = run.next();
        if (next.done) { state.done = true; state.progress = 1; break; }
        if (next.value) [state.progress, state.label] = next.value;
      } while (now() - start < budget / 2);
      state.slices++;
      if (budget !== Infinity) state.worst = Math.max(state.worst, now() - start);
      return state;
    }
    return { pump, state };
  }

  // The showcase stage: its own small scene, so the lobby stays light while the map builds.
  function stage(THREE) {
    const Art = globalThis.ArenaArt, scene = new THREE.Scene(), lin = hex => Art.linear(THREE, hex);
    // Slate overhead, warm sand at the horizon.
    const backdrop = new THREE.CanvasTexture(Art.canvas(4, 256, (g, w, h) => {
      const grad = g.createLinearGradient(0, 0, 0, h);
      for (const [at, color] of [[0, '#161e24'], [.42, '#3a4248'], [.72, '#b8936a'], [1, '#7a5d43']]) grad.addColorStop(at, color);
      g.fillStyle = grad; g.fillRect(0, 0, w, h);
    }));
    backdrop.encoding = THREE.sRGBEncoding;
    scene.background = backdrop;
    scene.fog = new THREE.Fog(lin('#8a7058'), 10, 30);
    const camera = new THREE.PerspectiveCamera(36, 1, .1, 60);
    camera.position.set(0, 1.45, 4.1);
    camera.lookAt(0, .98, 0);
    const sun = new THREE.DirectionalLight(0xffe0b0, 1.05), rim = new THREE.DirectionalLight(0x9fc4ff, 1.1);
    sun.position.set(3, 6, 4);
    rim.position.set(-3, 2.5, -4);
    scene.add(new THREE.HemisphereLight(0xcfd8ff, 0x8a5a3a, .8), sun, rim);
    const stone = new THREE.MeshLambertMaterial({ color: lin('#dcb98a') }), dark = new THREE.MeshLambertMaterial({ color: lin('#a9764f') }),
      teal = new THREE.MeshLambertMaterial({ color: lin('#2f7f86') });
    const add = (geometry, material, x, y, z) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      scene.add(mesh);
      return mesh;
    };
    add(new THREE.CylinderGeometry(.82, .9, .18, 40), stone, 0, -.09, 0);
    add(new THREE.CylinderGeometry(1.15, 1.2, .14, 40), dark, 0, -.25, 0);
    add(new THREE.TorusGeometry(.84, .022, 8, 48), teal, 0, .005, 0).rotation.x = Math.PI / 2;
    add(new THREE.PlaneGeometry(40, 40), stone, 0, -.33, 0).rotation.x = -Math.PI / 2;
    add(new THREE.CircleGeometry(.46, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: .32, depthWrite: false }),
      0, .004, 0).rotation.x = -Math.PI / 2;
    // A colonnade and the dome behind the plinth.
    for (const x of [-4.6, -2.7, 2.7, 4.6]) {
      add(new THREE.CylinderGeometry(.26, .32, 3.4, 12), stone, x, 1.36, -4.2);
      add(new THREE.BoxGeometry(.8, .22, .8), dark, x, 3.16, -4.2);
    }
    for (const x of [-3.65, 3.65]) add(new THREE.BoxGeometry(2.7, .36, .6), stone, x, 3.45, -4.2);
    add(new THREE.SphereGeometry(2.1, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), teal, 0, 2.5, -9);
    add(new THREE.CylinderGeometry(2.15, 2.25, 2.9, 28), stone, 0, 1.1, -9);

    const operators = globalThis.ArenaOperators.create(THREE, scene, () => 1);
    const actor = { id: 0, alive: true, side: 'CT', skin: 0, weapon: 'm4', x: 0, y: 0, z: 0, yaw: Math.PI - .45, pitch: 0, crouch: 0, vx: 0, vz: 0,
      plant: 0, defuse: 0, reload: null, onGround: true, breathe: 0 };
    const view = { actors: [actor], hidden: null, drops: [], nades: [], bomb: null };
    let spin = Math.PI - .45;
    function update(t, dt, reduced) {
      actor.breathe = reduced ? 0 : Math.sin(t * 2.1) * .008;
      actor.yaw = spin;
      operators.update(t, dt, view);
    }
    // Step back far enough that the plinth clears both panels and the figure stays between header and dock.
    function resize(width, height) {
      camera.aspect = width / height;
      const panel = Math.max(264, Math.min(320, width * .22)), narrow = width < 1100;
      const free = Math.max(160, width - (narrow ? 1 : 2) * (panel + 20) - (narrow ? 20 : 0)), availH = Math.max(160, height - 192);
      camera.position.z = Math.max(4.6, 4.104 * height / free, 3.694 * height / availH);
      camera.lookAt(0, .98, 0);
      // 24 px up; with only the left panel showing, also over to the middle of what is left.
      camera.setViewOffset(width, height, narrow ? -panel / 2 : 0, 24, width, height);
      camera.updateProjectionMatrix();
    }
    return { scene, camera, actor, update, resize, turn: dx => { spin += dx * .012; } };
  }

  /* actions: pick(key, value), deploy(), warmup(), mute(), settings(), exit(), ready() */
  function create(root, actions) {
    const layer = el('div', 'lobby', root);
    const head = el('div', 'lbar', layer);
    el('h1', 'brand', head, '砂城 · 星光行动');
    const count = el('span', 'count', head);
    const tools = el('div', 'tools', head);
    const mute = el('button', '', tools, '🔊 (M)');
    mute.onclick = () => actions.mute();
    const sound = muted => { mute.textContent = muted ? '🔇 (M)' : '🔊 (M)'; };
    const gear = el('button', '', tools, '⚙ 设置');
    gear.onclick = () => actions.settings();
    const home = el('button', '', tools, '⏏ 返回小镇');
    home.onclick = () => actions.exit();

    // Narrow windows show one panel at a time.
    const strip = el('div', 'ltabs', layer);
    const sides = ['地图 · 模式', '阵营 · 装束'].map((title, i) => {
      const b = el('button', '', strip, title);
      b.onclick = () => openSide(i);
      return b;
    });
    function openSide(n) {
      layer.className = 'lobby' + (n ? ' tab-r' : '');
      sides.forEach((b, i) => { b.className = i === n ? 'on' : ''; });
    }
    openSide(0);

    const left = el('div', 'lpanel', layer);
    el('h3', '', left, '地图');
    const cards = Maps.LIST.map(map => {
      const card = el('button', 'map' + (map.locked ? ' locked' : ''), left);
      const mini = el('canvas', '', card);
      mini.width = 84; mini.height = 72;
      const body = el('span', '', card);
      el('b', '', body, map.name); el('small', '', body, map.desc); el('em', '', body, map.locked ? '🔒 ' + map.tags.join(' · ') : map.tags.join(' · '));
      Maps.drawMini(mini, map.id);
      card.onclick = () => { if (!map.locked) actions.pick('map', map.id); };
      return { map, card };
    });
    const warn = el('p', 'warn', left);
    const group = (parent, title, key, list, extra = '') => {
      el('h3', '', parent, title);
      const row = el('div', 'row ' + extra, parent);
      return { key, buttons: list.map(([value, label]) => {
        const b = el('button', '', row, label);
        b.onclick = () => actions.pick(key, value);
        return { value, b, label };
      }) };
    };
    const groups = [group(left, '模式', 'mode', MODES), group(left, '电脑强度', 'tier', TIERS)];
    const backfill = el('button', 'toggle', left);

    const right = el('div', 'rpanel', layer);
    groups.push(group(right, '阵营', 'side', SIDES));
    const kitGroup = group(right, '装束', 'skin', [[0, ''], [1, ''], [2, '']]);
    const gunGroup = group(right, '展示武器', 'show', SHOWCASE.map(id => [id, WEAPONS[id].zh]), 'small');
    el('h3', '', right, '小队');
    const squad = el('div', 'squad', right);
    const slots = Array.from({ length: 7 }, () => {
      const row = el('div', 'slot', squad);
      return { row, name: el('span', '', row), badge: el('em', '', row) };
    });

    const bottom = el('div', 'cta', layer);
    const line = el('i', 'progressline', bottom);
    const buttons = el('div', 'row', bottom);
    const deploy = el('button', 'go', buttons, '进入战局');
    deploy.onclick = () => actions.deploy();
    const warm = el('button', '', buttons, '急停靶场热身');
    warm.onclick = () => actions.warmup();
    const status = el('p', 'status', bottom);
    el('small', '', bottom, '拖动角色旋转 · 1/2/3 选模式 · Enter 进入');

    // ------------------------------------------------ briefing
    const brief = el('div', 'briefing', root), sheet = el('div', 'sheet', brief);
    const briefMap = el('canvas', '', sheet);
    briefMap.width = 320; briefMap.height = 270;
    const briefName = el('h2', '', sheet), badge = el('p', 'badge', sheet);
    const track = el('div', 'bar', sheet), fill = el('i', '', track), percent = el('small', '', sheet), tip = el('p', 'tip', sheet);
    let briefing = null, tips = 0;

    // ------------------------------------------------ notices
    const alert = el('div', 'overlay notice', root), box = el('div', 'sheet', alert);
    const alertText = el('h2', '', box), alertRow = el('div', 'row', box);
    let alertNodes = [];
    function notice(text, choices) {
      for (const b of alertNodes) b.remove();
      alertNodes = [];
      alert.style.display = text ? 'flex' : 'none';
      if (!text) return;
      alertText.textContent = text;
      alertNodes = choices.map(([label, run]) => {
        const b = el('button', '', alertRow, label);
        b.onclick = () => { notice(null); run(); };
        return b;
      });
    }
    notice(null);

    /* picked: { mode, side, tier, skin, show }, net: ArenaNet state */
    let lastSide = '';
    function sync(picked, net) {
      const guest = net.role === 'guest', online = net.role !== 'solo';
      const shared = guest ? net.settings : { map: picked.map, mode: picked.mode, tier: picked.tier, backfill: picked.backfill };
      for (const { map, card } of cards) {
        card.className = 'map' + (map.locked ? ' locked' : '') + (map.id === shared.map ? ' on' : '');
        card.disabled = map.locked || guest;
      }
      const unknown = !Maps.playable(shared.map);
      warn.textContent = unknown ? Maps.UNKNOWN : guest ? '地图与规则由房主决定' : '';
      for (const { key, buttons: list } of groups) {
        const value = key === 'side' ? picked.side : shared[key];
        for (const { value: v, b } of list) {
          b.className = v === value ? 'on' : '';
          b.disabled = guest && key !== 'side';
        }
      }
      const side = picked.side === 'T' ? 'T' : 'CT';
      if (side !== lastSide) {
        lastSide = side;
        kitGroup.buttons.forEach(({ b }, i) => { b.textContent = globalThis.ArenaOperators.KITS[side][i][1]; });
      }
      for (const { value, b } of kitGroup.buttons) b.className = picked.skin === value ? 'on' : '';
      for (const { value, b } of gunGroup.buttons) b.className = picked.show === value ? 'on' : '';
      backfill.textContent = `AI 补位：${shared.backfill ? '开' : '关'}`;
      backfill.className = 'toggle' + (shared.backfill ? ' on' : '');
      backfill.disabled = guest;
      backfill.onclick = () => actions.pick('backfill', !shared.backfill);
      const roster = online ? net.roster : [{ name: '你', ready: true, host: true, side: picked.side }];
      count.textContent = online ? `● 联机 ${roster.length} 人` : '● 单人';
      slots.forEach((slot, i) => {
        const r = roster[i];
        slot.row.className = 'slot' + (r ? '' : ' empty');
        slot.name.textContent = r ? `${r.name}${r.side === 'auto' ? '' : ' · ' + r.side}` : shared.backfill ? '空位 · AI 补位' : '空位';
        slot.badge.textContent = !r ? '' : r.host ? '房主' : r.ready ? '已准备' : '未准备';
      });
      const me = roster.find(r => !r.host && r.peerId === net.self);
      deploy.textContent = !guest ? '进入战局' : net.running ? '加入战局' : me?.ready ? '取消准备' : '准备就绪';
      deploy.disabled = unknown;
    }

    function show(on) {
      layer.style.display = on ? 'block' : 'none';
      if (!on) notice(null);
    }
    let shown = -1;
    function ready(state) {
      const value = state.done ? 100 : Math.round(state.progress * 100);
      if (value === shown) return;
      shown = value;
      status.textContent = state.done ? '✓ 地图已就绪' : `后台准备地图… ${value}%`;
      line.style.transform = `scaleX(${value / 100})`;
      line.style.opacity = state.done ? '0' : '1';
    }
    // info: { map, mode, side, at }
    function startBriefing(info) {
      briefing = info;
      brief.style.display = 'flex';
      Maps.drawMini(briefMap, info.map);
      briefName.textContent = Maps.nameOf(info.map);
      badge.textContent = `${MODES.find(m => m[0] === info.mode)?.[1] || ''}${info.mode === 'range' ? '' : ' · ' + SIDES.find(s => s[0] === info.side)?.[1]}`;
      tip.textContent = TIPS[tips++ % TIPS.length];
    }
    // True once the map is ready and the card has been up long enough to read.
    function stepBriefing(t, state) {
      if (!briefing) return false;
      const seen = Math.min(1, (t - briefing.at) / MIN_BRIEFING);
      const value = Math.min(state.done ? 1 : state.progress, state.done ? seen : .99);
      fill.style.transform = `scaleX(${value.toFixed(3)})`;
      percent.textContent = `${Math.round(value * 100)}%`;
      if (!state.done || seen < 1) return false;
      endBriefing();
      return true;
    }
    function endBriefing() { briefing = null; brief.style.display = 'none'; }
    endBriefing();
    show(false);
    return { sync, show, ready, sound, notice, startBriefing, stepBriefing, endBriefing, get briefing() { return briefing; } };
  }

  globalThis.ArenaLobby = Object.freeze({ create, stage, slicer, SHOWCASE, MIN_BRIEFING });
})();
