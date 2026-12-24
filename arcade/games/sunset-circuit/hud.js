/* HAPPY RACE · race overlay, finish podium and the tabbed pause panel. The HUD only writes to the DOM when a
   value changes. */
(() => {
  'use strict';
  const ICONS = { turbo: '🚀', triple: '⏫', rocket: '🎯', shield: '🛡️', emp: '⚡', banana: '🍌' };
  const ROLL = Object.values(ICONS);
  const GEARS = [0, 11, 20, 29, 38, 58];
  const clockText = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
  const shade = t => `rgb(${Math.round(56 + 188 * t)},${Math.round(198 - 2 * t)},${Math.round(217 - 133 * t)})`;
  const ordinal = n => n + (['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th');
  const gearOf = v => { let g = 0; while (g < 4 && Math.abs(v) >= GEARS[g + 1]) g++; return g; };
  function el(tag, cls, parent, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }

  // A height-shaded ribbon from the track's own points, so map and road cannot disagree.
  function outline(g, track, w, h) {
    const pts = track.minimap, size = Math.min(w, h) - 10, ox = (w - size) / 2, oy = (h - size) / 2;
    g.lineCap = 'round';
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      g.lineWidth = pass ? Math.max(2.5, size / 36) : Math.max(5, size / 20);
      g.strokeStyle = pass ? shade(a.t) : '#0d1216';
      g.beginPath(); g.moveTo(ox + a.u * size, oy + a.v * size); g.lineTo(ox + b.u * size, oy + b.v * size); g.stroke();
    }
    // Start and finish: a small chequer on the line.
    const s = pts[0];
    for (let i = 0; i < 4; i++) { g.fillStyle = (i + (i >> 1)) & 1 ? '#0d1216' : '#ffffff'; g.fillRect(ox + s.u * size - 4 + (i & 1) * 4, oy + s.v * size - 4 + (i >> 1) * 4, 4, 4); }
  }

  function create(host) {
    const Core = globalThis.CircuitCore;
    host.replaceChildren();
    const crest = el('div', 'hud crest', host), place = el('b', '', crest), field = el('small', '', crest);
    const info = el('div', 'hud laps', host), lap = el('b', '', info), time = el('span', '', info), split = el('em', '', info);
    const slot = el('div', 'hud item', host), icon = el('b', '', slot), itemName = el('small', '', slot), hint = el('kbd', '', slot, 'E');
    const center = el('div', 'hud center', host), watching = el('div', 'hud watching', host);
    const map = el('canvas', 'hud minimap', host), dial = el('canvas', 'hud dial', host);
    const speed = el('div', 'hud speed', host), digits = el('b', '', speed), unit = el('small', '', speed), gear = el('span', '', speed);
    const gauge = el('div', 'hud gauge', host);
    const bars = [0, 1, 2].map(() => el('i', '', el('span', '', gauge)));
    map.width = map.height = 180;
    dial.width = 220; dial.height = 120;
    const g = map.getContext?.('2d'), d = dial.getContext?.('2d');
    const last = new Map();
    let back = null, backId = '', banner = '', bannerFor = 0, mapClock = 0, splitFor = 0, rankWas = 0, flip = false, uses = 0, held = null, dialKey = '';

    function set(node, value, key = 'textContent') {
      let seen = last.get(node);
      if (!seen) last.set(node, seen = {});
      if (seen[key] === value) return false;
      seen[key] = value;
      if (key === 'transform') node.style.transform = value; else node[key] = value;
      return true;
    }
    function say(text, seconds = 1.6) { banner = text; bannerFor = seconds; }
    function delta(seconds) {
      split.textContent = `${seconds < 0 ? '−' : '+'}${Math.abs(seconds).toFixed(2)}s`;
      split.className = seconds < 0 ? 'good' : 'bad';
      splitFor = 2;
    }
    function drawDial(rpm) {
      d.clearRect(0, 0, 220, 120);
      d.lineWidth = 12; d.lineCap = 'butt';
      const from = Math.PI * .95, sweep = Math.PI * 1.1;
      const arc = (a, b, color) => { d.strokeStyle = color; d.beginPath(); d.arc(110, 108, 94, from + sweep * a, from + sweep * b); d.stroke(); };
      arc(0, 1, '#ffffff22');
      arc(.82, 1, '#ff5a3666');
      if (rpm > 0) arc(0, Math.min(rpm, .82), '#38c6d9');
      if (rpm > .82) arc(.82, rpm, '#ff5a36');                // redline
    }

    function update(state, dt, extra = {}) {
      const me = state.player, track = Core.trackOf(state.trackId), spectating = !!extra.spectator;
      const position = Core.rank(state);
      set(place, state.mode === 'tt' ? 'TT' : ordinal(position));
      set(field, state.mode === 'tt' ? '计时赛' : `${position}/${state.karts.length}`);
      if (rankWas && position !== rankWas) { flip = !flip; crest.className = `hud crest ${position < rankWas ? 'up' : 'down'}${flip ? ' again' : ''}`; }
      rankWas = position;
      set(lap, `第 ${Math.min(state.laps, me.lap + 1)} / ${state.laps} 圈`);
      set(time, clockText(me.finish ?? state.t));
      splitFor -= dt;
      set(split, splitFor <= 0, 'hidden');
      set(watching, spectating ? '车队已满 · 观战' : '');

      // Item slot: cycle while drawing, then a steady ready pulse.
      const rolling = me.roll > 0, item = rolling ? null : me.item;
      set(icon, rolling ? ROLL[Math.floor(state.t * 12) % ROLL.length] : item ? ICONS[item] : '');
      set(itemName, item ? Core.ITEMS[item].name + (me.itemCount > 1 ? ` ×${me.itemCount}` : '') : '');
      set(slot, rolling ? 'hud item rolling' : item ? 'hud item ready' : 'hud item', 'className');
      if (item && !held) uses++;
      held = item;
      set(hint, !(item && uses <= 2), 'hidden');

      // Speed, gear and the rpm sweep.
      const mph = extra.units === 'mph', shown = Math.round(Math.abs(me.v) * (mph ? 2.237 : 3.6)), at = gearOf(me.v);
      set(digits, String(shown));
      set(unit, mph ? 'mph' : 'km/h');
      set(gear, String(at + 1));
      const rpm = Math.round(Math.max(0, Math.min(1, .15 + .85 * (Math.abs(me.v) - GEARS[at]) / (GEARS[at + 1] - GEARS[at]))) * 30) / 30;
      const key = Math.abs(me.v) < .5 ? '0' : String(rpm);
      if (d && key !== dialKey) { dialKey = key; drawDial(Number(key)); }
      for (let i = 0; i < 3; i++) {
        const lo = [0, .35, .7][i], hi = [.35, .7, 1][i];
        const fill = Math.round(Math.max(0, Math.min(1, (me.charge - lo) / (hi - lo))) * 20) / 20;
        set(bars[i], `scaleX(${fill})`, 'transform');
      }
      set(gauge, me.charge >= 1 ? 'hud gauge full' : 'hud gauge', 'className');

      bannerFor -= dt;
      const warning = !spectating && me.incoming > 0 ? '⚠ 导弹锁定!' : !spectating && me.wrong > 1 ? '逆行!' : '';
      set(center, state.count > 0 ? String(Math.ceil(Math.min(3, state.count))) : state.t < .9 ? 'GO!' : warning || (bannerFor > 0 ? banner : ''));
      const counting = state.count > 0 || state.t < .9, beat = Math.ceil(Math.min(3, state.count));
      set(center, counting ? `hud center beat${beat & 1 ? ' again' : ''}` : warning ? 'hud center warn' : bannerFor > 0 ? 'hud center say' : 'hud center', 'className');

      if (g && track && (mapClock -= dt) <= 0) {
        mapClock = .066;
        if (backId !== track.id) {                       // draw the road once, then stamp it
          backId = track.id;
          back = document.createElement('canvas');
          back.width = back.height = 180;
          const b = back.getContext?.('2d');
          if (b) outline(b, track, 180, 180);
        }
        g.clearRect(0, 0, 180, 180);
        if (back) g.drawImage(back, 0, 0);
        for (const k of state.karts) {
          if (k === me) continue;
          const p = track.project(k.x, k.z);
          g.fillStyle = k.color;
          g.beginPath(); g.arc(5 + p.u * 170, 5 + p.v * 170, 4.5, 0, 7); g.fill();
        }
        // Ourselves: a bold chevron pointing the way we face.
        const p = track.project(me.x, me.z), x = 5 + p.u * 170, y = 5 + p.v * 170, s = -Math.sin(me.h), c = -Math.cos(me.h);
        g.fillStyle = me.color; g.strokeStyle = '#ffffff'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(x + s * 9, y + c * 9); g.lineTo(x - s * 6 - c * 6, y - c * 6 + s * 6); g.lineTo(x - s * 2, y - c * 2);
        g.lineTo(x - s * 6 + c * 6, y - c * 6 - s * 6); g.closePath(); g.fill(); g.stroke();
      }
    }
    return {
      update, say, delta,
      show() {
        host.hidden = false; last.clear(); bannerFor = splitFor = 0; rankWas = uses = 0; held = null; backId = ''; dialKey = ''; mapClock = 0;
        crest.className = 'hud crest';
      },
      hide() { host.hidden = true; },
    };
  }

  /* Podium and table. rows: Core.results() order; points: {kartId: total} for a cup, or null. */
  function results(host, { title, rows, points, note, buttons }) {
    host.replaceChildren();
    const box = el('div', 'sheet', host);
    el('h2', '', box, title);
    const podium = rows.length ? el('div', 'podium', box) : null;
    for (const i of [1, 0, 2]) {
      const r = rows[i];
      if (!r) continue;
      const step = el('div', `step p${i + 1}${r.me ? ' me' : ''}`, podium);
      el('i', 'dot', step).style.background = r.color;
      el('b', '', step, r.name);
      el('span', '', step, ordinal(i + 1));
    }
    const table = rows.length ? el('table', '', box) : null, head = table && el('tr', '', table);
    if (head) for (const name of ['名次', '车手 / 赛车', '总时间', '最快单圈', '差距', ...(points ? ['积分'] : [])]) el('th', '', head, name);
    rows.forEach((r, i) => {
      const tr = el('tr', r.me ? 'me' : '', table);
      const cells = [String(i + 1), `${r.name} · ${globalThis.CircuitCore.kartOf(r.kart).name}`, (r.done ? '' : '≈') + clockText(r.time),
        r.best ? clockText(r.best) : '—', i ? '+' + (r.time - rows[0].time).toFixed(2) : '—', ...(points ? [String(points[r.id] || 0)] : [])];
      for (const c of cells) el('td', '', tr, c);
    });
    for (const line of note) el('p', '', box, line);
    const dock = el('div', 'actions', box);
    for (const [text, run, primary] of buttons) {
      const b = el('button', primary ? 'primary' : '', dock, text);
      b.type = 'button';
      b.onclick = () => run();
    }
    host.hidden = false;
    host.querySelector?.('button')?.focus?.();
  }

  const TABS = [['drive', '驾驶操控'], ['audio', '音频混音'], ['video', '画面效果'], ['keys', '键位说明']];
  const KEYS = [['驾驶', [['W A S D / 方向键', '油门、刹车、转向'], ['Space / Shift', '漂移、跳台特技'], ['R', '回到赛道']]],
    ['道具', [['E', '使用道具'], ['S + E', '向后抛']]],
    ['界面', [['Q', '后视'], ['M', '静音'], ['Esc', '暂停 / 继续']]]];
  /* model(): {settings, muted}; on: change(patch), mix(bus, value), preview(bus), mute(). */
  function panel(host, model, on) {
    let tab = 'drive', shown = null;
    function render() {
      const { title, online, buttons } = shown, { settings, muted } = model();
      host.replaceChildren();
      const box = el('div', 'modal', host);
      const head = el('header', '', box);
      el('h2', '', head, title);
      if (online) el('p', '', head, '联机比赛仍在进行');
      const rail = el('nav', '', box), body = el('div', 'body', box);
      for (const [id, name] of TABS) {
        const b = el('button', tab === id ? 'on' : '', rail, name);
        b.type = 'button';
        b.setAttribute('aria-selected', String(tab === id));
        b.onclick = () => { tab = id; render(); };
      }
      const row = name => { const r = el('div', 'row', body); el('span', '', r, name); return r; };
      const choose = (name, key, options) => {
        const r = row(name);
        for (const [value, text] of options) {
          const b = el('button', settings[key] === value ? 'seg on' : 'seg', r, text);
          b.type = 'button';
          b.setAttribute('aria-pressed', String(settings[key] === value));
          b.onclick = () => { on.change({ [key]: value }); render(); };
        }
      };
      if (tab === 'drive') {
        choose('转向辅助', 'assist', [[true, '开'], [false, '关']]);
        choose('视角距离', 'distance', [['near', '近'], ['mid', '中'], ['far', '远']]);
        choose('速度单位', 'units', [['kmh', 'km/h'], ['mph', 'mph']]);
      } else if (tab === 'audio') {
        const r = row('总开关'), mute = el('button', muted ? 'seg on' : 'seg', r, muted ? '🔇 已静音' : '🔊 有声');
        mute.type = 'button';
        mute.onclick = () => { on.mute(); render(); };
        for (const [bus, name] of [['engine', '引擎'], ['sfx', '音效'], ['ui', '界面']]) {
          const line = row(name), input = el('input', '', line), value = el('b', '', line, `${Math.round(settings.mix[bus] * 100)}%`);
          input.type = 'range'; input.min = '0'; input.max = '100'; input.step = '5'; input.value = String(Math.round(settings.mix[bus] * 100));
          input.setAttribute('aria-label', name + '音量');
          input.oninput = () => { on.mix(bus, input.value / 100); value.textContent = `${input.value}%`; };
          input.onchange = () => on.preview(bus);               // a real sample on release
        }
      } else if (tab === 'video') {
        choose('画质', 'quality', [['auto', '自动'], ['high', '精细'], ['balanced', '均衡']]);
        choose('减弱镜头动态', 'calm', [[true, '开'], [false, '关'], [null, '跟随房间']]);
      } else {
        for (const [group, list] of KEYS) {
          const r = el('div', 'keys', body);
          el('h4', '', r, group);
          for (const [key, what] of list) { const line = el('p', '', r); el('kbd', '', line, key); el('span', '', line, what); }
        }
      }
      const foot = el('footer', '', box);
      for (const [text, run] of buttons) { const b = el('button', '', foot, text); b.type = 'button'; b.onclick = () => run(); }
    }
    return {
      open(next) { shown = next; host.hidden = false; render(); host.querySelector?.('footer button')?.focus?.(); },
      close() { shown = null; host.hidden = true; host.replaceChildren(); },
      get isOpen() { return !!shown; },
    };
  }

  globalThis.CircuitHud = Object.freeze({ create, results, panel, outline, clockText, ordinal, ICONS, TABS });
})();
