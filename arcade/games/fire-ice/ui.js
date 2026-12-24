/* The DOM around the canvas: the temple map, result and notice panels and the in-game HUD. It only
   shows what it is given; main.js decides. Text goes in as textContent. */
(() => {
  'use strict';
  const WINGS = Object.freeze([
    ['forest', '森林翼', '苔石与藤蔓'], ['light', '光棱翼', '砂岩与镜光'], ['wind', '风冰翼', '霜石与气流'], ['crystal', '水晶翼', '紫晶与传送门'],
  ]);
  const MODES = Object.freeze([['duo', '本地双人', 'WASD ＋ 方向键'], ['solo', '单人切换', 'Q/Tab 换人 · E 跟随'], ['online', '联机协作', '各控一位元素宝']]);
  // The keys of each mode, for the line under the map.
  const KEYS = Object.freeze({
    duo: [['WASD', '🔥 火宝'], ['↑ ↓ ← →', '❄️ 冰宝'], ['S / ↓', '机关']],
    solo: [['WASD / 方向键', '移动 · 跳'], ['S / ↓', '机关'], ['Q', '换人'], ['E', '同伴跟随']],
    online: [['WASD / 方向键', '移动 · 跳'], ['S / ↓', '机关'], ['T', '聊天'], ['1 2 3', '标记']],
  });
  const clock = s => (Number.isFinite(s) ? `${s.toFixed(1)}s` : '—');

  function create(document, handlers) {
    const $ = id => document.getElementById(id);
    const keys = new Map();
    // Rebuild a region only when what it shows has changed.
    const changed = (slot, model) => {
      const key = JSON.stringify(model) || '';
      if (keys.get(slot) === key) return false;
      keys.set(slot, key);
      return true;
    };
    function make(parent, tag, className, text) {
      const el = document.createElement(tag);
      if (className) el.className = className;
      if (text !== undefined) el.textContent = text;
      parent.appendChild(el);
      return el;
    }
    function button(parent, className, text, fn, disabled) {
      const el = make(parent, 'button', className, text);
      el.type = 'button';
      if (disabled) el.disabled = true;
      el.addEventListener('click', () => { el.blur(); fn(); });
      return el;
    }

    // ------------------------------------------------------------ title and chapter map
    function map(model) {
      const page = $('map');
      if (!changed('map', model)) return;
      page.hidden = !model;
      page.textContent = '';
      if (!model) return;
      const root = make(page, 'div', 'temple');
      const top = make(root, 'div', 'title');
      make(top, 'h1', '', '冰火柴人 · 元素神庙');
      make(top, 'p', 'score', `奖牌总分 ${model.score} / 36`);
      button(top, 'quiet', '返回小镇 (Esc)', handlers.exit);
      const modes = make(root, 'div', 'modes');
      for (const [id, name, hint] of MODES) {
        const el = button(modes, model.mode === id ? 'mode on' : 'mode', '', () => handlers.mode(id));
        make(el, 'b', '', name);
        make(el, 'small', '', hint);
      }
      if (model.mode === 'online') {
        const lobby = make(root, 'div', 'lobby');
        make(lobby, 'p', '', model.lobby.status);
        if (model.lobby.host) {
          for (const [el, name] of [['fire', '🔥 当火宝'], ['ice', '❄️ 当冰宝']])
            button(lobby, model.lobby.role === el ? `pick ${el} on` : `pick ${el}`, name, () => handlers.role(el));
        }
      }
      const wings = make(root, 'div', 'wings');
      WINGS.forEach(([theme, name, hint], w) => {
        const wing = make(wings, 'section', `wing ${theme}`);
        make(wing, 'h2', '', name);
        make(wing, 'p', 'hint', hint);
        const row = make(wing, 'div', 'cards');
        for (const c of model.chapters.slice(w * 3, w * 3 + 3)) {
          const card = button(row, c.i === model.selected ? 'card on' : 'card', '', () => handlers.chapter(c.i), !c.open || !model.pickable);
          make(card, 'span', 'num', c.open ? String(c.i + 1) : '🔒');
          make(card, 'b', '', c.name);
          make(card, 'span', c.medal ? `medal ${c.medal}` : 'medal none', c.medal || '·');
          make(card, 'small', '', `宝石 ${c.gems}/${c.total}`);
          make(card, 'small', '', `最佳 ${clock(c.best)}`);
        }
      });
      // One big way in: the next chapter to clear, or in the online lobby the chosen one.
      const go = model.enter, enter = button(root, 'primary enter', '', handlers.enter, !go.ready);
      make(enter, 'b', '', go.first ? '进入神庙 · 开始冒险' : '进入神庙 · 继续冒险');
      make(enter, 'small', '', go.note || `第 ${go.chapter + 1} 章 · ${model.chapters[go.chapter].name}`);
      const keys = make(root, 'div', 'keys');
      for (const [key, what] of [...KEYS[model.mode], ['M', '声音'], ['Esc', '返回小镇']]) {
        const item = make(keys, 'span');
        make(item, 'kbd', '', key);
        make(item, 'span', '', what);
      }
    }

    // ------------------------------------------------------------ results and notices
    function panel(model) {
      const root = $('panel');
      if (!changed('panel', model)) return;
      root.hidden = !model;
      root.textContent = '';
      if (!model) return;
      const box = make(root, 'div', 'box');
      make(box, 'h2', '', model.title);
      if (model.medal) make(box, 'div', `badge ${model.medal}`, model.medal);
      for (const line of model.lines || []) make(box, 'p', '', line);
      const row = make(box, 'div', 'row');
      for (const b of model.buttons || []) button(row, b.primary ? 'primary' : '', b.text, b.fn, b.disabled);
    }

    // ------------------------------------------------------------ in-game
    function hud(m) {
      if (!changed('hud', m)) return;
      $('chapter').textContent = `${m.level + 1}. ${m.name}`;
      $('wing').textContent = m.wing;
      $('wing').className = `wingtag ${m.theme}`;
      $('timer').textContent = `${m.time.toFixed(1)} / ${m.par}s`;
      $('parfill').style.width = `${Math.min(100, m.time / m.par * 100)}%`;
      $('parfill').className = m.time > m.par ? 'over' : '';
      $('gems-fire').textContent = `🔥 ${m.fire[0]}/${m.fire[1]}`;
      $('gems-ice').textContent = `❄️ ${m.ice[0]}/${m.ice[1]}`;
      $('mute').textContent = m.muted ? '🔇 (M)' : '🔊 (M)';
      $('solo').hidden = m.mode !== 'solo';
      $('follow').textContent = m.follow ? '同伴跟随 (E)' : '同伴原地 (E)';
      $('swap').textContent = `⇄ 操控 ${m.active === 'fire' ? '火宝' : '冰宝'} (Q)`;
      $('online').hidden = m.mode !== 'online';
      $('legend').textContent = m.mode === 'duo' ? '火宝 WASD · 冰宝 方向键 · S/↓ 机关'
        : m.mode === 'solo' ? 'WASD/方向键 · S/↓ 机关 · Q 换人 · E 跟随' : 'WASD/方向键 · S/↓ 机关 · T 聊天';
      $('tip').textContent = m.tip;
    }
    function toast(text) {
      if (!changed('toast', text)) return;
      $('toast').hidden = !text;
      $('toast').textContent = text || '';
    }

    return Object.freeze({ map, panel, hud, toast });
  }

  globalThis.FireIceUI = Object.freeze({ create, WINGS });
})();
