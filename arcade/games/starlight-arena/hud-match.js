/* Match HUD: radar, top bar, killfeed, buy menu, scoreboard, name tags, flash and smoke overlays, reports.
   createElement only; per-frame changes are text, transform and opacity. */
(() => {
  'use strict';
  const Map3 = globalThis.ArenaMap, { WEAPONS } = globalThis.ArenaTune;
  const SVG = 'http://www.w3.org/2000/svg';
  const BUY = Object.freeze([
    ['手枪', ['glock', 'usp', 'deagle']], ['步枪', ['ak', 'm4', 'awp']], ['装备', ['vest', 'helmet', 'kit']], ['投掷物', ['flash', 'smoke', 'he']],
  ]);
  const GEAR_NAMES = { vest: '防弹衣', helmet: '防弹衣+头盔', kit: '拆弹钳' };
  const REASONS = { elimination: '全歼对手', time: '时间耗尽', bomb: 'C4 爆炸', defuse: 'C4 已拆除' };
  const ICONS = {
    head: 'M8 1a6 6 0 100 12A6 6 0 008 1zm0 3a3 3 0 110 6 3 3 0 010-6zM7 0h2v3H7zM7 11h2v3H7zM1 6h3v2H1zM12 6h3v2h-3z',
    wall: 'M1 2h5v12H1zM10 2h5v12h-5zM0 7h16v2H0z',
    smoke: 'M4 12a3 3 0 010-6 4 4 0 017-2 3 3 0 012 6 3 3 0 01-3 2z',
    blind: 'M1 7c3-5 11-5 14 0-3 5-11 5-14 0zm7-2.500a2.500 2.500 0 100 5 2.500 2.500 0 000-5zM2 13L13 1l1.500 1.300L3.500 14.300z',
    c4: 'M2 4h12v9H2zM5 6h6v2H5zM7 1h2v3H7z',
    he: 'M8 4a5 5 0 110 10A5 5 0 018 4zM6 1h5v2H9v2H7V3H6z',
  };
  const AT = { ct: '#6fa8ff', t: '#e8b25a' };

  function el(tag, cls, parent, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }
  function svg(path, box, cls) {
    const node = document.createElementNS(SVG, 'svg'), shape = document.createElementNS(SVG, 'path');
    node.setAttribute('viewBox', box);
    node.setAttribute('class', cls);
    shape.setAttribute('d', path);
    shape.setAttribute('fill', 'currentColor');
    node.appendChild(shape);
    return node;
  }
  // Side silhouettes straight from the viewmodel's own profiles.
  const silhouettes = new Map();
  function silhouette(id) {
    let s = silhouettes.get(id);
    if (s) return s;
    const model = globalThis.ArenaViewmodel?.MODELS[id];
    if (!model) return { d: ICONS[id] || ICONS.he, box: '0 0 16 16' };
    let d = '', x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (const p of model.parts) {
      const points = p.points || [[p.u0, p.v - p.r], [p.u1, p.v - p.r], [p.u1, p.v + p.r], [p.u0, p.v + p.r]];
      points.forEach(([u, v], i) => {
        const x = u * 100, y = -v * 100;
        d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      });
      d += 'Z';
    }
    silhouettes.set(id, s = { d, box: `${x0.toFixed(1)} ${y0.toFixed(1)} ${(x1 - x0).toFixed(1)} ${(y1 - y0).toFixed(1)}` });
    return s;
  }
  function cached(apply) {
    let last;
    return value => { if (value !== last) { last = value; apply(value); } };
  }
  const text = node => cached(v => { node.textContent = v; });
  const style = (node, key) => cached(v => { node.style[key] = v; });
  const clock = s => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;

  function create(root, actions) {
    const layer = el('div', 'match', root);

    // ------------------------------------------------ overlays under the panels
    const fog = el('div', 'fog', layer), flash = el('div', 'flash', layer);
    const hurtArc = el('div', 'hurtarc', layer);
    const tags = el('div', 'tags', layer);
    const tagNodes = Array.from({ length: 9 }, () => {
      const node = el('span', 'tag', tags);
      return { node, name: text(node), move: style(node, 'transform'), show: style(node, 'opacity'), kind: cached(v => { node.className = v; }) };
    });

    // ------------------------------------------------ radar
    const radar = el('div', 'radar', layer);
    const world = el('canvas', 'radarmap', radar);
    const SCALE = 3.2, SIZE = 200;
    world.width = Math.ceil(Map3.W * SCALE); world.height = Math.ceil(Map3.D * SCALE);
    {
      const g = world.getContext('2d');
      const px = x => (x - Map3.X0) * SCALE, pz = z => (z - Map3.Z0) * SCALE;
      g.fillStyle = 'rgba(214,190,150,.78)';
      for (const r of Map3.FLOORS) g.fillRect(px(r.x0), pz(r.z0), (r.x1 - r.x0) * SCALE + .5, (r.z1 - r.z0) * SCALE + .5);
      g.fillStyle = 'rgba(92,70,110,.9)';
      for (const s of Map3.solids) g.fillRect(px(s.x0), pz(s.z0), (s.x1 - s.x0) * SCALE, (s.z1 - s.z0) * SCALE);
      g.strokeStyle = 'rgba(232,96,60,.85)'; g.lineWidth = 2;
      g.font = 'bold 22px sans-serif'; g.fillStyle = 'rgba(232,96,60,.9)'; g.textAlign = 'center'; g.textBaseline = 'middle';
      for (const [name, [x0, x1, z0, z1]] of Object.entries(Map3.PLANT)) {
        g.strokeRect(px(x0), pz(z0), (x1 - x0) * SCALE, (z1 - z0) * SCALE);
        g.fillText(name, px((x0 + x1) / 2), pz((z0 + z1) / 2));
      }
    }
    const turn = style(world, 'transform');
    const dots = Array.from({ length: 11 }, () => {
      const node = el('i', 'dot', radar);
      return { move: style(node, 'transform'), show: style(node, 'opacity'), kind: cached(v => { node.className = v; }) };
    });
    const callout = el('div', 'callout', layer), setCallout = text(callout);

    // ------------------------------------------------ top bar
    const top = el('div', 'topbar', layer);
    const left = el('div', 'faces', top), leftScore = el('b', 'score', top), middle = el('div', 'clock', top),
      rightScore = el('b', 'score', top), right = el('div', 'faces', top);
    const faces = [left, right].map(parent => Array.from({ length: 5 }, () => {
      const node = el('span', 'face', parent);
      return cached(v => { node.className = v; node.textContent = v.includes('dead') ? '✕' : v.includes('bomb') ? '▣' : v.includes('you') ? '你' : '●'; });
    }));
    const setLeft = text(leftScore), setRight = text(rightScore), setClock = text(middle), clockKind = cached(v => { middle.className = v; });
    const money = el('div', 'money', layer), setMoney = text(money);
    const progress = el('div', 'progress', layer), progressText = el('span', '', progress), progressBar = el('i', '', el('div', 'bar', progress));
    const setProgress = style(progress, 'display'), setProgressText = text(progressText), setBar = style(progressBar, 'transform');
    const note = el('div', 'note', layer), setNote = text(note);

    // ------------------------------------------------ killfeed
    const feed = el('div', 'feed', layer);
    let rows = [];
    function kill(t, e, you) {
      const row = el('div', 'row' + (e.by === you ? ' mine' : '') + (e.target === you ? ' lost' : ''), feed);
      const name = a => el('span', a.side === 'CT' ? 'ct' : 't', row, a.name);
      if (e.by) name(e.by);
      if (e.assist) { el('em', '', row, '+'); name(e.assist); }
      const gun = silhouette(e.weapon);
      row.appendChild(svg(gun.d, gun.box, 'gun'));
      for (const [flag, icon, label] of [[e.blind, 'blind', '致盲中'], [e.smoke, 'smoke', '穿烟'], [e.wall, 'wall', '穿箱'], [e.head, 'head', '爆头']]) {
        if (!flag) continue;
        const mark = svg(ICONS[icon], '0 0 16 16', 'icon ' + icon);
        mark.setAttribute('aria-label', label);
        row.appendChild(mark);
      }
      name(e.target);
      rows.push({ row, until: t + 6 });
      if (rows.length > 5) rows.shift().row.remove();
    }

    // ------------------------------------------------ banners and reports
    const banner = el('div', 'banner', layer);
    const bannerTitle = el('h2', '', banner), bannerSub = el('p', '', banner), bannerMvp = el('p', 'mvp', banner);
    let bannerUntil = 0;
    function announce(t, title, sub, mvp, seconds = 4.5) {
      bannerTitle.textContent = title; bannerSub.textContent = sub || ''; bannerMvp.textContent = mvp || '';
      bannerUntil = t + seconds;
    }
    const roundEnd = (t, e) => announce(t, `${e.side === 'CT' ? '防守方 CT' : '进攻方 T'} 胜利`, REASONS[e.reason],
      `★ MVP ${e.mvp.name} · ${e.kills} 击杀 · ${e.damage} 伤害`);
    const report = el('div', 'report panel', layer);
    let reportUntil = 0;
    function death(t, you, actors, e) {
      report.textContent = '';
      el('h3', '', report, e.by ? `${e.by.name} 用 ${WEAPONS[e.weapon]?.zh || 'C4'} 淘汰了你${e.head ? '（爆头）' : ''}` : '你被炸飞了');
      for (const [label, book] of [['你造成的伤害', you.dealt], ['你受到的伤害', you.taken]]) {
        const entries = Object.entries(book).filter(([, v]) => v > 0);
        el('p', '', report, `${label}：${entries.length ? entries.map(([id, v]) => `${actors[id].name} ${v}`).join(' · ') : '无'}`);
      }
      reportUntil = t + 5;
    }

    // ------------------------------------------------ buy menu
    const shop = el('div', 'overlay shop', root);
    // A click beside the sheet closes the shop and hands the mouse back to the game.
    shop.onclick = e => { if (e.target === shop) actions.closeShop(); };
    const sheet = el('div', 'sheet', shop);
    const shopTitle = el('h2', '', sheet), columns = el('div', 'cols', sheet);
    const items = BUY.map(([title, list], c) => {
      const col = el('div', 'col', columns);
      el('h3', '', col, `${c + 1} · ${title}`);
      return list.map((id, i) => {
        const b = el('button', '', col);
        el('kbd', '', b, String(i + 1));
        const g = silhouette(id);
        if (globalThis.ArenaViewmodel?.MODELS[id]) b.appendChild(svg(g.d, g.box, 'gun'));
        el('span', 'label', b, GEAR_NAMES[id] || WEAPONS[id].zh);
        const price = el('em', '', b);
        b.onclick = () => actions.buy(id);
        return { id, price: text(price), kind: cached(v => { b.className = v; }) };
      });
    });
    el('p', '', sheet, '先按列号再按序号（B 2 1 = AK） · R 一键复购 · B 关闭');
    // ------------------------------------------------ team chat (online)
    const chatLog = el('div', 'chatlog', root), chatBox = el('input', 'chatbox', root);
    chatBox.maxLength = 48;
    chatBox.placeholder = '说点什么，Enter 发送';
    chatBox.style.display = 'none';
    let lines = [], chatting = false, swallowT = false;
    function chatLine(name, text) {
      lines.push({ node: el('p', '', chatLog, `${name}：${text}`), until: null });
      if (lines.length > 6) lines.shift().node.remove();
    }
    function chat(open) {
      chatting = open;
      chatBox.style.display = open ? 'block' : 'none';
      if (open) { chatBox.value = ''; swallowT = true; chatBox.focus(); }
      else { swallowT = false; chatBox.blur(); }
      actions.typing?.(open);
    }
    chatBox.addEventListener('keydown', e => {
      e.stopPropagation();
      // The T that opened the box may still be held down and repeating.
      if (swallowT && e.code === 'KeyT') { e.preventDefault(); return; }
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') { e.preventDefault(); if (chatBox.value.trim()) actions.say(chatBox.value); chat(false); }
      else if (e.key === 'Escape') { e.preventDefault(); chat(false); }
    });
    chatBox.addEventListener('keyup', e => { e.stopPropagation(); if (e.code === 'KeyT') swallowT = false; });
    chatBox.addEventListener('beforeinput', e => { if (swallowT && String(e.data).toLowerCase() === 't') e.preventDefault(); });
    function tickChat(t) {
      for (let i = lines.length - 1; i >= 0; i--) {
        lines[i].until ??= t + 7;
        if (t > lines[i].until) { lines[i].node.remove(); lines.splice(i, 1); }
      }
    }

    let column = -1;
    const setShopTitle = text(shopTitle), setShop = style(shop, 'display');
    // Returns the item id once a column and a row have both been typed.
    function shopKey(digit) {
      if (column < 0) { if (digit >= 1 && digit <= BUY.length) column = digit - 1; return null; }
      const id = BUY[column][1][digit - 1] || null;
      column = -1;
      return id;
    }
    function drawShop(open, match, you) {
      setShop(open ? 'flex' : 'none');
      if (!open) { column = -1; return; }
      setShopTitle(match.mode === 'tdm' ? '免费购买' : `购买 · $${you.money}`);
      items.forEach((list, c) => list.forEach(item => {
        const why = match.refusal(you, item.id);
        item.price(match.mode === 'tdm' ? '免费' : `$${match.price(you, item.id)}`);
        item.kind((why === '金钱不足' ? 'poor' : why ? 'off' : '') + (c === column ? ' pick' : ''));
      }));
    }

    // ------------------------------------------------ scoreboard and end card
    const board = el('div', 'overlay board', root);
    const table = el('div', 'sheet', board);
    const endRow = el('div', 'row', board);
    for (const [label, fn] of [['再来一局', () => actions.again()], ['主菜单', () => actions.menu()], ['返回小镇', () => actions.exit()]]) {
      const b = el('button', label === '再来一局' ? 'go' : '', endRow, label);
      b.onclick = fn;
    }
    const setBoard = style(board, 'display'), setEnd = style(endRow, 'display');
    let drawnAt = -9;
    function drawBoard(show, ended, match, you, t) {
      setBoard(show || ended ? 'flex' : 'none');
      setEnd(ended ? 'flex' : 'none');
      if (!(show || ended) || Math.abs(t - drawnAt) < .25) return;
      drawnAt = t;
      table.textContent = '';
      el('h2', '', table, ended ? (match.winner === you.team ? '胜利！' : '落败') + ` ${match.score[you.team]} : ${match.score[1 - you.team]} · 得分 ${match.townScore(you)}`
        : `记分板 · ${match.score[you.team]} : ${match.score[1 - you.team]}`);
      for (const team of [you.team, 1 - you.team]) {
        const grid = el('div', 'grid ' + (match.sides[team] === 'CT' ? 'ct' : 't'), table);
        for (const h of [match.sides[team] === 'CT' ? 'CT 防守' : 'T 进攻', '击杀', '死亡', '助攻', '爆头率', 'ADR', '金钱', '状态']) el('b', '', grid, h);
        for (const a of match.actors.filter(a => a.team === team).sort((x, y) => y.kills - x.kills)) {
          const cells = [a.name, a.kills, a.deaths, a.assists, a.kills ? Math.round(a.hsKills / a.kills * 100) + '%' : '—',
            Math.round(a.damage / Math.max(1, a.rounds || 1 + a.deaths)),
            match.mode === 'defuse' && (team === you.team || ended) ? '$' + a.money : '—',
            a.alive ? (a.c4 && team === you.team ? '携带 C4' : a.kit && team === you.team ? '带钳' : '存活') : '阵亡'];
          for (const c of cells) el('span', a === you ? 'you' : '', grid, String(c));
        }
      }
    }

    // ------------------------------------------------ per frame
    let hurtAt = -9, hurtYaw = 0;
    const setFog = style(fog, 'opacity'), setFlash = style(flash, 'opacity'), flashTone = style(flash, 'background'),
      setArc = style(hurtArc, 'opacity'), turnArc = style(hurtArc, 'transform'), setBanner = style(banner, 'opacity'),
      setReport = style(report, 'display'), setLayer = style(layer, 'display'), setMoneyShow = style(money, 'display');
    function hurt(t, yaw) { hurtAt = t; hurtYaw = yaw; }

    /* v: { t, match, you, view, fixedNorth, reduced, fog, blind, use, tags: [{x,y,name,enemy}], buy, board } */
    function update(v) {
      const { t, match, you, view } = v, mine = you.side;
      // Flash: full for the first 45 %, then eased out.
      let white = 0;
      if (view.blindUntil > t) {
        const k = 1 - (view.blindUntil - t) / view.blindFor;
        white = k < .45 ? 1 : 1 - Math.pow((k - .45) / .55, 2) * (3 - 2 * (k - .45) / .55);
      }
      setFlash(white.toFixed(2));
      flashTone(v.reduced ? '#b7a795' : '#ffffff');
      setFog((v.fog * .93).toFixed(2));
      const since = t - hurtAt;
      setArc(since < 1.2 ? (1 - since / 1.2).toFixed(2) : '0');
      turnArc(`translate(-50%,-50%) rotate(${(view.yaw - hurtYaw).toFixed(2)}rad)`);

      for (let i = 0; i < tagNodes.length; i++) {
        const tag = v.tags[i], node = tagNodes[i];
        node.show(tag ? '1' : '0');
        if (!tag) continue;
        node.name(tag.name);
        node.kind(tag.enemy ? 'tag foe' : 'tag');
        node.move(`translate(${tag.x | 0}px,${tag.y | 0}px) translate(-50%,-100%)`);
      }

      // Radar: the map turns about the player.
      const angle = v.fixedNorth ? 0 : view.yaw, c = Math.cos(angle), s = Math.sin(angle), half = SIZE / 2;
      const ox = (view.x - Map3.X0) * SCALE, oz = (view.z - Map3.Z0) * SCALE;
      turn(`translate(${half}px,${half}px) rotate(${angle.toFixed(3)}rad) translate(${(-ox).toFixed(1)}px,${(-oz).toFixed(1)}px)`);
      let n = 0;
      const dot = (x, z, kind, facing) => {
        const dx = (x - view.x) * SCALE, dz = (z - view.z) * SCALE;
        let px = dx * c - dz * s, py = dx * s + dz * c;
        const far = Math.hypot(px, py), edge = half - 7;
        if (far > edge) { px *= edge / far; py *= edge / far; }
        const d = dots[n++];
        if (!d) return;
        d.show('1'); d.kind('dot ' + kind);
        d.move(`translate(${(half + px).toFixed(0)}px,${(half + py).toFixed(0)}px)` + (facing === undefined ? '' : ` rotate(${(angle - facing).toFixed(2)}rad)`));
      };
      for (const a of match.actors) {
        if (!a.alive) continue;
        if (a === view) dot(a.x, a.z, 'me', a.yaw);
        else if (a.team === you.team) dot(a.x, a.z, mine === 'CT' ? 'ct' : 't', a.yaw);
        else if (match.spotted(a, you.team)) dot(a.x, a.z, 'foe');
      }
      const bomb = match.bomb;
      if (bomb.state === 'planted' || (bomb.state === 'dropped' && mine === 'T')) dot(bomb.x, bomb.z, 'c4' + (t % .8 < .4 ? ' on' : ''));
      for (; n < dots.length; n++) dots[n].show('0');
      let near = '', best = 1e9;
      for (const [name, x, z] of Map3.CALLOUTS) { const d = Math.hypot(x - view.x, z - view.z); if (d < best) { best = d; near = name; } }
      setCallout(near);

      // Top bar: your team on the left.
      [you.team, 1 - you.team].forEach((team, k) => {
        const members = match.actors.filter(a => a.team === team);
        for (let i = 0; i < 5; i++) {
          const a = members[i];
          faces[k][i](`face ${match.sides[team] === 'CT' ? 'ct' : 't'}${a.alive ? '' : ' dead'}${a === you ? ' you' : ''}${a.c4 && team === you.team ? ' bomb' : ''}`);
        }
      });
      setLeft(String(match.score[you.team])); setRight(String(match.score[1 - you.team]));
      const planted = match.phase === 'planted';
      const remain = match.mode === 'tdm' ? match.tdmEnd - t : planted ? 40 - (t - bomb.plantedAt) : match.phaseEnd - t;
      setClock(planted ? `C4 ${clock(remain)}` : clock(Math.ceil(remain)));
      clockKind('clock' + (planted ? ' armed' + (t % 1 < .5 ? ' pulse' : '') : match.phase === 'freeze' ? ' freeze' : ''));
      setMoneyShow(match.mode === 'defuse' ? 'block' : 'none');
      setMoney(`$${you.money}${you.kit ? ' · 拆弹钳' : ''}${you.c4 ? ' · 携带 C4' : ''} · ⚡${you.nades.flash} ☁${you.nades.smoke} ✹${you.nades.he}`);

      const planting = view.plant > 0, defusing = view.defuse > 0;
      setProgress(planting || defusing ? 'block' : 'none');
      if (planting || defusing) {
        setProgressText(planting ? '安放 C4…' : view.kit ? '拆除中（拆弹钳）…' : '拆除中…');
        setBar(`scaleX(${Math.min(1, planting ? view.plant / 3.2 : view.defuse / (view.kit ? 5 : 10)).toFixed(3)})`);
      }
      let hintText = '';
      if (!you.alive) hintText = view === you ? '已阵亡' : `观战 ${view.name} · 左键切换`;
      else if (match.phase === 'freeze') hintText = '冻结时间 · 按 B 购买';
      else if (match.phase === 'live' && you.c4 && match.siteAt(you.x, you.z)) hintText = '按住 E 安放 C4';
      else if (planted && you.side === 'CT' && Math.hypot(you.x - bomb.x, you.z - bomb.z) < 1.5) hintText = '按住 E 拆除';
      else if (you.shieldUntil > t) hintText = '复活护盾（开火即失效）';
      setNote(hintText);

      for (let i = rows.length - 1; i >= 0; i--) if (t > rows[i].until) { rows[i].row.remove(); rows.splice(i, 1); }
      setBanner(t < bannerUntil ? '1' : '0');
      setReport(t < reportUntil && !you.alive ? 'block' : 'none');
      drawShop(v.buy, match, you);
      drawBoard(v.board, match.phase === 'over', match, you, t);
      tickChat(t);
    }
    function reset() {
      for (const r of rows) r.row.remove();
      rows = [];
      bannerUntil = reportUntil = 0; hurtAt = drawnAt = -9;
    }
    function show(on) {
      setLayer(on ? 'block' : 'none');
      chatLog.style.display = on ? 'block' : 'none';
      if (!on && chatting) chat(false);
      if (!on) { setShop('none'); setBoard('none'); }
    }
    show(false);
    return { update, kill, announce, roundEnd, death, hurt, reset, show, shopKey, silhouette, chat, chatLine,
      get chatting() { return chatting; } };
  }

  globalThis.ArenaMatchHud = Object.freeze({ BUY, create });
})();
