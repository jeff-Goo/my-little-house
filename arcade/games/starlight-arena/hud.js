/* Heads-up display. Built with createElement; per-frame changes touch only text, transform and opacity. */
(() => {
  'use strict';
  const { WEAPONS, RAD } = globalThis.ArenaTune;
  const COLORS = ['#5cff8f', '#6ff2ff', '#ffe45c', '#ffffff', '#ff6bd6'];
  const CROSS = Object.freeze({ color: '#5cff8f', size: 6, thick: 2, gap: 3, outline: true, dot: false, still: false });
  const BINDS = [
    ['移动', [['W A S D', '移动'], ['Shift', '静步'], ['C / Ctrl', '蹲'], ['空格', '跳']]],
    ['战斗', [['左键', '射击'], ['右键', '开镜 / 重刀'], ['R', '换弹'], ['F', '检视']]],
    ['装备', [['1 2 3', '换枪'], ['滚轮', '换枪'], ['Q', '上一把']]],
    ['界面', [['M', '静音'], ['Esc', '暂停 / 继续']]],
  ];
  const MORE = {
    range: [[], [], [['4', 'AWP'], ['B', '选枪']], [['5–8', '靶位'], ['E', '重置靶位']]],
    match: [[], [['左 + 右', '投掷物中抛']], [['4', '投掷物'], ['B', '购买'], ['E', '安放 / 拆除 / 换枪'], ['G', '丢枪']], [['Tab', '记分板'], ['T', '队内聊天（联机）']]],
  };

  // The one crosshair geometry, shared by the screen and the workshop preview. Pixels from the centre.
  const gapFor = (cross, cone, fov, height) => Math.round(cross.gap + Math.tan(cone * RAD) / Math.tan(fov / 2 * RAD) * height / 2);
  function crossShapes({ size, thick }, gap) {
    return [0, 1, 2, 3].map(i => {
      const flat = i < 2, far = (i % 2 ? 1 : -1) * (gap + size / 2);
      return { w: flat ? size : thick, h: flat ? thick : size, x: flat ? far : 0, y: flat ? 0 : far };
    });
  }
  const shadow = cross => (cross.outline ? '0 0 0 1px rgba(0,0,0,.65)' : 'none');

  function el(tag, cls, parent, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }
  // Write to the DOM only when the value changes.
  function cached(apply) {
    let last;
    return value => { if (value !== last) { last = value; apply(value); } };
  }
  const textOf = node => cached(v => { node.textContent = v; });
  const styleOf = (node, key) => cached(v => { node.style[key] = v; });

  function create(root, settings, actions) {
    // ------------------------------------------------ crosshair and hit markers
    const cross = el('div', 'cross', root);
    const arms = [0, 1, 2, 3].map(() => el('i', '', cross));
    const dot = el('b', '', cross);
    const marker = el('div', 'marker', root);
    for (let i = 0; i < 4; i++) el('i', 'm' + i, marker);
    const bloom = el('div', 'bloom', root);
    const toast = el('div', 'toast', root);
    const scope = el('div', 'scope', root);
    const lens = el('div', 'lens', scope);
    el('i', 'h', lens); el('i', 'v', lens);
    const ring = el('div', 'ring', lens);

    // ------------------------------------------------ ammo, health, hint
    const ammo = el('div', 'panel ammo', root);
    const gunName = el('div', 'name', ammo), count = el('div', 'count', ammo);
    const mag = el('span', 'mag', count), reserve = el('span', 'reserve', count);
    const health = el('div', 'panel health', root);
    el('span', 'label', health, '✚'); const hp = el('span', 'mag', health, '100');
    el('span', 'label', health, '⛨'); const armor = el('span', 'mag', health, '100');
    const slots = el('div', 'slots', root);
    const slotNodes = ['1 主武器', '2 手枪', '3 匕首', '4 AWP'].map(t => el('span', '', slots, t));
    const hint = el('div', 'hint', root);

    // ------------------------------------------------ range panel
    const panel = el('div', 'panel range', root);
    const title = el('div', 'title', panel), tip = el('div', 'tip', panel);
    const big = el('div', 'big', panel), sub = el('div', 'sub', panel);
    const spray = el('canvas', 'spray', panel);
    spray.width = 220; spray.height = 250;
    const g = spray.getContext('2d');

    function drawSpray(weapon, group) {
      g.clearRect(0, 0, 220, 250);
      const pattern = WEAPONS[weapon].pattern;
      if (!pattern) return;
      const scale = 24, ox = 110, oy = 225;                       // pixels per degree
      let x = 0, y = 0;
      g.strokeStyle = 'rgba(255,255,255,.45)'; g.lineWidth = 1.5; g.beginPath();
      pattern.forEach((p, i) => {
        x += p[0]; y += p[1];
        if (i) g.lineTo(ox + x * scale, oy - y * scale); else g.moveTo(ox + x * scale, oy - y * scale);
      });
      g.stroke();
      g.fillStyle = '#ffd76a';
      group.forEach(([gx, gy]) => { g.beginPath(); g.arc(ox + gx * scale, oy - gy * scale, 3, 0, 7); g.fill(); });
      g.strokeStyle = '#5cff8f'; g.strokeRect(ox - 4, oy - 4, 8, 8);
      g.fillStyle = 'rgba(255,255,255,.6)'; g.font = '11px sans-serif';
      g.fillText('白线=理想弹道  黄点=你的弹着', 6, 12);
    }

    // ------------------------------------------------ weapon selector
    const selector = el('div', 'overlay selector', root);
    const sheet = el('div', 'sheet', selector);
    el('h2', '', sheet, '选择武器');
    const grid = el('div', 'grid', sheet);
    globalThis.ArenaTune.ORDER.forEach((id, i) => {
      const b = el('button', '', grid);
      el('kbd', '', b, String(i + 1)); el('span', '', b, WEAPONS[id].zh);
      b.onclick = () => actions.pick(id);
    });
    el('p', '', sheet, '按数字键选枪 · B 关闭');

    // ------------------------------------------------ pause and settings: one tabbed panel
    const card = el('div', 'overlay card', root);
    const box = el('div', 'sheet config', card);
    const top = el('div', 'chead', box);
    const heading = el('h1', '', top), lead = el('p', 'lead', top);
    const body = el('div', 'cbody', box), rail = el('div', 'tabs', body), pages = el('div', 'pages', body);
    let kindNow = null, lastGap = -1;
    // A click on the dimmed game behind the card goes back to it.
    card.onclick = e => { if (e.target === card && kindNow === 'pause') actions.resume(); };
    const tabs = ['操作与灵敏度', '音频控制', '准星工坊', '键位总览'].map((title, i) => {
      const button = el('button', '', rail, title), page = el('div', 'page', pages);
      button.onclick = () => openTab(i);
      return { button, page };
    });
    function openTab(n) {
      tabs.forEach(({ button, page }, i) => { button.className = i === n ? 'on' : ''; page.style.display = i === n ? '' : 'none'; });
      if (n === 2) drawPreview();
    }

    // Every control reads its value back through this, so reset and reopen stay honest.
    const refresh = [];
    const sync = () => { for (const fn of refresh) fn(); };
    function slider(parent, label, min, max, step, get, set, { show = String, number = false, done } = {}) {
      const row = el('label', 'field', parent);
      el('span', '', row, label);
      const input = el('input', '', row);
      Object.assign(input, { type: 'range', min, max, step });
      const out = el(number ? 'input' : 'em', number ? 'num' : '', row);
      if (number) Object.assign(out, { type: 'number', min, max, step });
      const paint = () => { input.value = get(); if (number) out.value = get().toFixed(2); else out.textContent = show(get()); };
      const apply = v => { if (Number.isFinite(v)) set(Math.max(min, Math.min(max, v))); paint(); };
      input.oninput = () => apply(+input.value);
      if (number) out.onchange = () => apply(out.value === '' ? NaN : +out.value);
      if (done) input.onchange = done;
      refresh.push(paint);
    }
    function toggle(parent, label, get, set) {
      const b = el('button', 'switch', parent);
      const paint = () => { b.textContent = `${label}：${get() ? '开' : '关'}`; b.className = 'switch' + (get() ? ' on' : ''); };
      b.onclick = () => { set(!get()); paint(); };
      refresh.push(paint);
    }
    const percent = v => Math.round(v * 100) + '%';

    const controls = tabs[0].page;
    slider(controls, '鼠标灵敏度', .2, 3, .01, () => settings.sens, v => { settings.sens = v; actions.save(); }, { number: true });
    slider(controls, '开镜倍率', .5, 1.5, .05, () => settings.scopeSens, v => { settings.scopeSens = v; actions.save(); },
      { show: v => v.toFixed(2) + '×' });
    toggle(controls, '雷达固定北向', () => settings.fixedNorth, v => { settings.fixedNorth = v; actions.save(); });

    const audio = tabs[1].page;
    const mute = el('button', 'switch', audio, '🔊 (M)');
    mute.onclick = () => actions.mute();
    const sound = muted => { mute.textContent = muted ? '🔇 (M)' : '🔊 (M)'; };
    slider(audio, '主音量', 0, 1, .01, () => settings.volume, v => { settings.volume = v; actions.save(); },
      { show: percent, done: () => actions.sample('master') });
    for (const [bus, label] of [['guns', '枪械'], ['steps', '脚步'], ['world', '环境'], ['ui', '界面']]) {
      slider(audio, label, 0, 1, .01, () => settings.mix[bus], v => { settings.mix[bus] = v; actions.save(); },
        { show: percent, done: () => actions.sample(bus) });
    }

    // ------------------------------------------------ crosshair workshop
    const work = tabs[2].page;
    const preview = el('canvas', 'preview', work);
    preview.width = 320; preview.height = 180;
    el('small', 'note2', work, '按住预览，查看移动时的扩散');
    const pen = preview.getContext('2d');
    let spreading = false, spread = 0;
    function drawPreview() {
      const cross = settings.cross;
      // Sky above, sun-lit sand and deep shadow below: the three grounds a crosshair has to read on.
      pen.fillStyle = '#8fb4d9'; pen.fillRect(0, 0, 320, 90);
      pen.fillStyle = '#d9b47c'; pen.fillRect(0, 90, 160, 90);
      pen.fillStyle = '#3a302a'; pen.fillRect(160, 90, 160, 90);
      // An AK's cone, standing and then running.
      const cone = cross.still ? 0 : WEAPONS.ak.cone + (WEAPONS.ak.moveMax * .45) * spread;
      const shapes = crossShapes(cross, gapFor(cross, cone, 74, 720));
      if (cross.dot) shapes.push({ w: cross.thick, h: cross.thick, x: 0, y: 0 });
      for (const { w, h, x, y } of shapes) {
        const left = 160 + x - w / 2, up = 90 + y - h / 2;
        if (cross.outline) { pen.fillStyle = 'rgba(0,0,0,.65)'; pen.fillRect(left - 1, up - 1, w + 2, h + 2); }
        pen.fillStyle = cross.color; pen.fillRect(left, up, w, h);
      }
    }
    function animate() {
      spread = spreading ? Math.min(1, spread + .12) : Math.max(0, spread - .12);
      drawPreview();
      if (spreading ? spread < 1 : spread > 0) requestAnimationFrame(animate);
    }
    function hold(on) {
      if (on === spreading) return;
      spreading = on;
      requestAnimationFrame(animate);
    }
    preview.onmousedown = () => hold(true);
    preview.onmouseleave = () => hold(false);
    window.addEventListener('mouseup', () => hold(false));
    const changed = () => { styleCross(); drawPreview(); actions.save(); };
    const tune = (key, label, min, max) => slider(work, label, min, max, 1, () => settings.cross[key], v => { settings.cross[key] = v; changed(); });
    tune('size', '准星线长', 2, 16);
    tune('thick', '准星粗细', 1, 5);
    tune('gap', '中心间距', 0, 12);
    const flags = el('div', 'row', work);
    toggle(flags, '描边', () => settings.cross.outline, v => { settings.cross.outline = v; changed(); });
    toggle(flags, '中心点', () => settings.cross.dot, v => { settings.cross.dot = v; changed(); });
    toggle(flags, '动态扩散', () => !settings.cross.still, v => { settings.cross.still = !v; changed(); });
    const colors = el('div', 'row swatches', work);
    const swatches = COLORS.map(c => {
      const b = el('button', 'swatch', colors);
      b.style.background = c; b.title = c;
      b.onclick = () => { settings.cross.color = c; changed(); sync(); };
      return b;
    });
    refresh.push(() => swatches.forEach((b, i) => { b.className = 'swatch' + (settings.cross.color === COLORS[i] ? ' on' : ''); }));
    const reset = el('button', '', colors, '重置准星');
    reset.onclick = () => { Object.assign(settings.cross, CROSS); changed(); sync(); };

    // ------------------------------------------------ keycaps
    const sheets = {};
    for (const kind of ['match', 'range']) {
      const list = sheets[kind] = el('div', 'keys', tabs[3].page);
      BINDS.forEach(([title, binds], i) => {
        const group = el('div', 'keygroup', list);
        el('h3', '', group, title);
        for (const [key, what] of [...binds, ...MORE[kind][i]]) {
          const line = el('p', '', group);
          el('kbd', '', line, key); el('span', '', line, what);
        }
      });
    }

    const stations = el('div', 'row stations', box);
    for (const s of Object.values(globalThis.ArenaRange.STATIONS)) {
      const b = el('button', '', stations, `${s.key} ${s.zh}`);
      b.onclick = () => actions.station(s.id);
    }
    const foot = el('div', 'cfoot', box);
    const primary = el('button', 'go', foot);
    primary.onclick = () => (kindNow === 'settings' ? actions.closeSettings() : actions.resume());
    const menu = el('button', '', foot, '返回大厅');
    menu.onclick = () => actions.menu();
    const exit = el('button', '', foot, '返回小镇');
    exit.onclick = () => actions.exit();

    function styleCross() {
      const { color, dot: showDot, thick } = settings.cross;
      cross.style.color = color;
      Object.assign(dot.style, { display: showDot ? 'block' : 'none', width: thick + 'px', height: thick + 'px', boxShadow: shadow(settings.cross) });
      lastGap = -1;
    }
    function shape(gap) {
      crossShapes(settings.cross, gap).forEach((s, i) => {
        const a = arms[i].style;
        a.width = s.w + 'px'; a.height = s.h + 'px'; a.boxShadow = shadow(settings.cross);
        a.transform = `translate(-50%,-50%) translate(${s.x}px,${s.y}px)`;
      });
    }
    styleCross();
    sync();
    openTab(0);

    const set = {
      name: textOf(gunName), mag: textOf(mag), reserve: textOf(reserve), hp: textOf(hp), armor: textOf(armor),
      title: textOf(title), tip: textOf(tip), big: textOf(big), sub: textOf(sub), hint: textOf(hint),
      cross: styleOf(cross, 'opacity'), scope: styleOf(scope, 'display'), ring: styleOf(ring, 'opacity'),
      spray: styleOf(spray, 'display'), slots: textOf(slotNodes[3]), panel: styleOf(panel, 'display'),
    };
    let sprayKey = '', markerAt = -9, markerHead = false, bloomAt = -9, toastUntil = 0;
    const setMarker = styleOf(marker, 'opacity'), setMarkerKind = cached(v => { marker.className = v; });
    const setBloom = styleOf(bloom, 'opacity'), setBloomScale = styleOf(bloom, 'transform'), setToast = styleOf(toast, 'opacity');
    const setSlot = cached(v => slotNodes.forEach((n, i) => { n.className = i === v ? 'on' : ''; }));

    /* v: { t, weapon, mag, reserve, hp, armor, cone, fov, height, level, moving, slot, station, stationInfo, range, reloading } */
    function update(v) {
      const gun = WEAPONS[v.weapon];
      set.name(gun.zh);
      set.mag(gun.kind === 'gun' ? String(v.mag) : '—');
      set.reserve(gun.kind === 'gun' ? (v.reloading ? '换弹中…' : '/ ' + v.reserve) : '');
      set.hp(String(v.hp)); set.armor(String(v.armor));
      setSlot(v.slot);
      set.slots(v.nade ? '4 投掷物' : '4 AWP');

      // The crosshair gap is the real cone projected onto this screen.
      const cone = settings.cross.still ? 0 : v.cone;
      const gap = gapFor(settings.cross, cone, v.fov, v.height);
      if (gap !== lastGap) { lastGap = gap; shape(gap); }
      set.cross(v.level || (v.weapon === 'awp') ? '0' : '1');     // an AWP has no hip-fire crosshair
      set.scope(v.level ? 'block' : 'none');
      set.ring(v.level ? String(Math.min(1, v.moving).toFixed(2)) : '0');

      const since = v.t - markerAt;
      setMarker(since >= 0 && since < (markerHead ? .18 : .09) ? '1' : '0');
      setMarkerKind(markerHead ? 'marker head' : 'marker');
      const k = v.t - bloomAt;
      setBloom(k >= 0 && k < .12 ? (1 - k / .12).toFixed(2) : '0');
      setBloomScale(k >= 0 && k < .12 ? `translate(-50%,-50%) scale(${(1 + k * 7).toFixed(2)})` : 'translate(-50%,-50%)');
      setToast(v.t < toastUntil ? '1' : '0');

      set.panel(v.range ? '' : 'none');
      if (!v.range) { set.hint(v.hint); return; }
      const s = v.station, r = v.range;
      set.title(`靶场 · ${s.zh}`);
      set.tip(s.tip);
      let headline = '', detail = '', showSpray = false;
      if (s.id === 'stop') {
        const last = r.stop.last;
        headline = !last ? '—' : last.ms === null ? (last.valid ? '✔ 精准' : '✘ 移动射击') : `${last.ms} ms`;
        detail = !last ? '标准：反向急停 78 ms · 松键滑停 203 ms'
          : `${last.valid ? '✔ 弹道精准' : '✘ 速度过快'}${last.method ? ' · ' + last.method : ''} · 78 ms 为最快 · 最佳 ${r.stop.best ?? '—'} · ${r.stop.good}/${r.stop.shots}`;
      } else if (s.id === 'spray') {
        showSpray = true;
        headline = r.spray.spreadDeg === null ? '—' : `散布 ${r.spray.spreadDeg.toFixed(2)}°`;
        detail = `${r.spray.group.length} 发 · 越小越好`;
        const key = v.weapon + r.spray.group.length + (r.spray.at | 0);
        if (key !== sprayKey) { sprayKey = key; drawSpray(v.weapon, r.spray.group); }
      } else if (s.id === 'aim') {
        const a = r.aim;
        headline = a.done ? a.done.medal : `${a.hits} / ${Math.min(30, a.index + 1)}`;
        detail = a.done ? `命中 ${a.done.hits}/30 · 平均 ${a.done.ms} ms · 按 E 再来一次`
          : a.times.length ? `上一个 ${Math.round(a.times[a.times.length - 1])} ms` : '一枪一个，超时 2.5 秒';
      } else {
        headline = '自由练习';
        detail = v.best ? `预瞄最佳：${v.best}` : '走到地面光圈按 E，或按 5–8';
      }
      set.big(headline); set.sub(detail);
      set.spray(showSpray ? 'block' : 'none');
      set.hint(v.hint);
    }
    function hit(t, head) { markerAt = t; markerHead = head; }
    function kill(t) { bloomAt = t; }
    function say(t, text) { toast.textContent = text; toastUntil = t + 1.6; }
    // kind: 'pause' | 'settings' | 'error' | null. mode: 'range' | 'match'.
    function show(kind, mode, online = false) {
      const was = kindNow;
      kindNow = kind;
      card.style.display = kind ? 'flex' : 'none';
      if (!kind) { spreading = false; spread = 0; return; }
      if (!was) { sync(); openTab(0); }
      heading.textContent = kind === 'settings' ? '设置' : kind === 'error' ? '砂城暂时打不开' : '暂停';
      lead.textContent = kind === 'error' ? '这台设备没有可用的 3D 画面（WebGL）。'
        : kind === 'pause' && online ? '联机对局仍在进行' : '设置会自动保存。';
      primary.textContent = kind === 'settings' ? '完成' : '继续 (Esc)';
      body.style.display = primary.style.display = kind === 'error' ? 'none' : '';
      stations.style.display = kind === 'pause' && mode === 'range' ? '' : 'none';
      menu.style.display = kind === 'pause' ? '' : 'none';
      sheets.range.style.display = mode === 'range' ? '' : 'none';
      sheets.match.style.display = mode === 'range' ? 'none' : '';
    }
    // The browser would not hand the mouse back yet.
    function waiting() { if (kindNow === 'pause') lead.textContent = '点击画面继续'; }
    const select = open => { selector.style.display = open ? 'flex' : 'none'; };
    select(false);
    return { update, hit, kill, say, show, waiting, select, sound };
  }

  globalThis.ArenaHud = Object.freeze({ create, COLORS, crossShapes, gapFor });
})();
