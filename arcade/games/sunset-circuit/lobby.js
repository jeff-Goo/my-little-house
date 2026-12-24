/* HAPPY RACE · the paddock lobby around the 3D turntable: modes and tracks on the left, garage and squad on
   the right, the start button and rules in the dock. Rebuilt only when something it shows has changed. */
(() => {
  'use strict';
  const MODES = [['gp', '大奖赛 3 站'], ['race', '单人竞速'], ['tt', '计时赛'], ['online', '好友联机']];
  const STATS = [['speed', '极速'], ['accel', '加速'], ['handling', '漂移操控'], ['weight', '车身重量']];
  const MEDALS = [['gold', '🥇 金牌'], ['silver', '🥈 银牌'], ['bronze', '🥉 铜牌']];
  const clockText = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
  function el(tag, cls, parent, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }

  /* on: pick(patch), start(), ready(), settings(), mute(), exit(), drag(dx). */
  function create(host, on) {
    const Core = globalThis.CircuitCore, Tracks = globalThis.CircuitTracks, Karts = globalThis.CircuitKarts;
    let signature = '', bar = null, note = null, progress = 0, noteText = '';

    function button(parent, key, text, cls, run, state = {}) {
      const node = el('button', cls, parent, text);
      node.type = 'button';
      node.setAttribute('data-key', key);
      if (state.selected !== undefined) node.setAttribute('aria-pressed', String(!!state.selected));
      if (state.selected) node.className += ' on';
      // Locked and host-only choices stay focusable, so the reason can be read.
      if (state.disabled) { node.setAttribute('aria-disabled', 'true'); node.className += ' off'; if (state.reason) node.title = state.reason; }
      else node.onclick = () => run();
      return node;
    }
    function section(parent, title) {
      const box = el('section', '', parent);
      el('h3', '', box, title);
      return box;
    }
    function outline(card, id) {
      const map = el('canvas', 'map', card);
      map.width = 72; map.height = 54;
      const g = map.getContext?.('2d');
      if (g) globalThis.CircuitHud.outline(g, Tracks.get(id), 72, 54);
    }

    function tracks(parent, view) {
      const list = el('div', 'tracks', section(parent, '赛道选择'));
      let leg = 0;
      for (const def of Tracks.LIST) {
        const selected = !def.locked && view.mode !== 'gp' && view.track === def.id;
        const card = button(list, 'track-' + def.id, undefined, 'card track' + (def.locked ? ' locked' : ''), () => on.pick({ track: def.id }),
          { selected, disabled: def.locked || view.guest || view.mode === 'gp', reason: def.locked ? '即将开放' : view.guest ? '由房主决定' : '大奖赛依次跑完三站' });
        if (def.locked) {
          el('i', 'lock', card, '🔒');
          const text = el('span', 'text', card);
          el('b', '', text, def.name);
          el('small', '', text, '即将开放');
          continue;
        }
        outline(card, def.id);
        const t = Tracks.get(def.id), best = view.records[def.id] || {}, text = el('span', 'text', card);
        leg++;
        el('b', '', text, (view.mode === 'gp' ? `第${leg}站 ` : '') + def.name);
        el('small', '', text, `${Math.round(t.length)} m · 爬升 ${Math.round(t.climb)} m`);
        const medal = best.race && MEDALS.find(([m]) => best.race <= def.medals[m]);
        el('small', '', text, `${best.lap ? '最佳单圈 ' + clockText(best.lap) : '暂无记录'} · ${medal ? medal[1] : '金牌 ' + clockText(def.medals.gold)}`);
      }
    }

    function garage(parent, view) {
      const box = section(parent, '车库选车'), grid = el('div', 'karts', box), bars = el('div', 'stats', box), ticks = [];
      const mine = Core.kartOf(view.kart);
      const compare = kart => STATS.forEach(([key], i) => { ticks[i].style.left = `${(kart || mine)[key] * 12.5}%`; ticks[i].hidden = !kart; });
      for (const kart of Core.KARTS) {
        const card = button(grid, 'kart-' + kart.id, undefined, 'card kart', () => on.pick({ kart: kart.id }), { selected: view.kart === kart.id });
        el('b', '', card, kart.name);
        el('small', '', card, kart.blurb);
        card.onpointerenter = card.onfocus = () => compare(kart);
        card.onpointerleave = card.onblur = () => compare(null);
      }
      for (const [key, name] of STATS) {
        const row = el('div', 'stat', bars);
        el('span', '', row, name);
        const track = el('span', 'bar', row);
        el('i', 'fill', track).style.width = `${mine[key] * 12.5}%`;
        const tick = el('i', 'tick', track);
        tick.hidden = true;
        ticks.push(tick);
        el('b', '', row, String(mine[key]));
      }
    }
    function paint(parent, view) {
      const row = el('div', 'swatches', section(parent, '涂装配色'));
      Karts.LIVERIES.forEach((color, i) => {
        const swatch = button(row, 'paint-' + i, String(i + 1), 'swatch', () => on.pick({ color }), { selected: view.color === color });
        swatch.style.background = color;
      });
    }
    function squad(parent, view) {
      const box = section(parent, '车队'), list = el('ol', 'squad', box), net = view.net;
      const racing = view.mode === 'online' && net ? net.roster.filter(r => r.slot >= 0).sort((a, b) => a.slot - b.slot) : [];
      for (let i = 0; i < 4; i++) {
        const row = el('li', '', list), who = racing[i];
        if (who) {
          el('i', 'dot', row).style.background = who.color;
          el('b', '', row, who.name);
          el('small', '', row, who.host ? '房主' : '已准备');
        } else if (i === 0 && view.mode !== 'online') {
          el('i', 'dot', row).style.background = view.color;
          el('b', '', row, '你');
          el('small', '', row, Core.kartOf(view.kart).name);
        } else {
          el('i', 'dot empty', row);
          el('b', '', row, '空位');
          el('small', '', row, view.mode === 'tt' ? '计时赛单独出发' : view.backfill || view.mode !== 'online' ? 'AI 补位' : '等待加入');
        }
      }
      if (view.mode !== 'online' || !net) return;
      for (const who of net.roster.filter(r => r.slot < 0)) {
        const row = el('p', 'waiting', box);
        row.textContent = `${who.name} · ${who.ready ? '观战' : '未准备'}`;
      }
      if (net.full) el('p', 'full', box, '车队已满 · 观战');
    }

    function dock(parent, view) {
      const net = view.net, online = view.mode === 'online';
      let label = '开始比赛', run = () => on.start(), disabled = false, reason = '';
      if (online && !view.connected) { disabled = true; reason = '先在房子里开房，或加入朋友的房间'; }
      else if (online && view.guest) {
        label = net.ready ? '取消准备' : net.full ? '加入观战' : '准备就绪';
        run = () => on.ready();
        reason = net.racing || net.phase === 'busy' ? '房主正在比赛 · 下一场出发' : net.ready ? '等待房主开赛' : '';
      }
      button(parent, 'go', label, 'primary', run, { disabled, reason });
      const rules = el('div', 'rules', parent);
      const group = (title, options, value, patch) => {
        const box = el('div', 'rule', rules);
        el('span', '', box, title);
        if (view.guest) return el('b', 'pill', box, options.find(([v]) => v === value)?.[1] || '');
        for (const [v, name] of options) button(box, `${patch}-${v}`, name, 'seg', () => on.pick({ [patch]: v }), { selected: v === value });
      };
      if (view.mode !== 'tt') {
        group('难度', Object.entries(Core.TIERS).map(([id, t]) => [id, t.name]), view.tier, 'tier');
        group('道具', [[true, '开'], [false, '关']], view.items, 'items');
        if (online) group('AI 补位', [[true, '开'], [false, '关']], view.backfill, 'backfill');
      }
      note = el('small', 'note', parent, reason || noteText);
      note.setAttribute('data-reason', reason);
    }

    /* model: config fields, records, net (CircuitNet view or null), connected, muted. */
    function render(model) {
      const net = model.net, guest = model.mode === 'online' && net?.role === 'guest';
      const view = { ...model, guest, ...(guest && { track: net.settings.track, tier: net.settings.tier, items: net.settings.items, backfill: net.settings.backfill }) };
      const next = JSON.stringify([view.mode, view.track, view.kart, view.color, view.tier, view.items, view.backfill, view.records, view.connected,
        view.muted, net && [net.role, net.roster, net.phase, net.ready, net.full, net.humans]]);
      if (next === signature) return;
      signature = next;
      const focus = document.activeElement?.getAttribute?.('data-key');
      host.replaceChildren();
      const stage = el('div', 'drag', host);
      let from = null;
      stage.onpointerdown = e => { from = e.clientX; stage.className = 'drag grabbing'; stage.setPointerCapture?.(e.pointerId); };
      stage.onpointermove = e => { if (from === null) return; on.drag(e.clientX - from); from = e.clientX; };
      stage.onpointerup = stage.onpointercancel = () => { from = null; stage.className = 'drag'; };

      const head = el('header', '', host);
      const brand = el('div', 'brand', head);
      el('h1', '', brand, 'HAPPY RACE');
      el('span', '', brand, '欢乐极速大奖赛');
      el('span', 'status' + (view.connected ? ' live' : ''), head, view.connected ? `● 联机 ${Math.min(4, net.humans)}/4` : '● 单人模式');
      const icons = el('div', 'icons', head);
      button(icons, 'mute', view.muted ? '🔇 (M)' : '🔊 (M)', 'icon', () => on.mute());
      button(icons, 'settings', '⚙ 设置', 'icon', () => on.settings());
      button(icons, 'exit', '⏏ 返回小镇', 'icon', () => on.exit());

      const left = el('aside', 'left', host);
      const modes = el('div', 'modes', section(left, '模式'));
      for (const [id, name] of MODES) button(modes, 'mode-' + id, name, 'seg', () => on.pick({ mode: id }), { selected: view.mode === id });
      tracks(left, view);
      const right = el('aside', 'right', host);
      garage(right, view);
      paint(right, view);
      squad(right, view);

      const foot = el('footer', '', host);
      dock(foot, view);
      bar = el('i', 'warm', foot);
      warm(progress, noteText);
      if (focus) host.querySelector?.(`[data-key="${focus}"]`)?.focus?.();
    }
    // The track warming up behind the lobby: a 2 px line and a few words.
    function warm(fraction, label) {
      progress = fraction; noteText = label;
      if (bar) { bar.style.transform = `scaleX(${fraction})`; bar.hidden = fraction >= 1; }
      if (note && !note.getAttribute?.('data-reason')) note.textContent = label;
    }
    return {
      render, warm,
      show(model) { host.hidden = false; signature = ''; render(model); host.querySelector?.('[data-key="go"]')?.focus?.(); },
      hide() { host.hidden = true; host.replaceChildren(); signature = ''; },
    };
  }
  globalThis.CircuitLobby = Object.freeze({ create, clockText, MODES });
})();
