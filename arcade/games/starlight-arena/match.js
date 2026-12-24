/* 「砂城」 modes: 5v5 bomb defusal and team deathmatch. Rounds, money, the C4, buying, drops and spotting.
   No DOM. Humans and bots drive their actors through the same input object and the same calls. */
(() => {
  'use strict';
  const Map3 = globalThis.ArenaMap, Sim = globalThis.ArenaSim, { MOVE: M, WEAPONS, NADE, NADES, SCOPE, RAD } = globalThis.ArenaTune;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const RULES = Object.freeze({ winRounds: 7, swapAfter: 6, freeze: 8, round: 105, plant: 3.2, fuse: 40, defuse: 10, kitDefuse: 5,
    buyWindow: 20, endPause: 5, start: 800, winElim: 3250, winBomb: 3500, lossBase: 1400, lossStep: 500, lossMax: 3400,
    plantBonus: 300, plantTeam: 800, cap: 16000, blast: 500, blastRadius: 17,
    tdmTime: 480, tdmKills: 60, respawn: 1.5, shield: 2 });
  const GEAR = Object.freeze({ vest: 650, helmet: 1000, helmetOnly: 350, kit: 400 });
  const NAMES = ['你', '阿蓝', '小舟', '北斗', '青柠', '赤羽', '砂狐', '铜铃', '夜莺', '老骆'];
  const SPOTS = Object.freeze({
    T: [[-6, 32], [-3, 33.5], [0, 31], [3, 33.5], [6, 32]],
    CT: [[-6, -31], [-3, -33], [0, -29.5], [3, -33], [6, -31]],
  });
  // Deathmatch spawns, spread over the whole town.
  const TDM_SPOTS = Object.freeze([[0, 33], [-9, 31], [9, 31], [16, 31.5], [31, 31], [32, 12], [32, -2], [34, -16], [20, -17],
    [11, 2], [0, 6], [0, -16], [0, -31], [-9, -31], [14, -31], [27, -24], [-22, -31], [-27, -24], [-35, -16], [-19, -17],
    [-35, 0], [-31.5, 20], [-28, 11], [-20, 31], [-10, -5], [4, -34]]);

  const yawTo = (ax, az, bx, bz) => Math.atan2(-(bx - ax), -(bz - az));
  const emptyInput = () => ({ f: false, b: false, l: false, r: false, walk: false, crouch: false, jump: false, use: false });

  function create(options = {}) {
    const mode = options.mode === 'tdm' ? 'tdm' : 'defuse';
    const world = Sim.createWorld(options.seed || 1), rng = world.rng;
    const humanSide = options.side === 'CT' || options.side === 'T' ? options.side : rng() < .5 ? 'CT' : 'T';
    const tiers = options.tiers || [options.tier || 'veteran', options.tier || 'veteran'];
    const match = {
      mode, world, t: 1, phase: 'freeze', phaseEnd: 0, liveAt: 0, round: 0, score: [0, 0],
      sides: [humanSide, humanSide === 'CT' ? 'T' : 'CT'], loss: [0, 0], actors: [], drops: [], winner: null, roundResult: null,
      bomb: { state: 'none', x: 0, y: 0, z: 0, carrier: null, plantedAt: 0, site: null, defuser: null, beepAt: 0, warned: false },
      out: [], brain: null, tdmEnd: 0, spotAt: 0, dropId: 0, plants: { A: 0, B: 0 }, roundsBySide: { CT: 0, T: 0 },
    };

    for (let i = 0; i < 10; i++) {
      const team = i < 5 ? 0 : 1, a = Sim.createPlayer(0, 0, 0, 'knife');
      Object.assign(a, { id: i, name: NAMES[i], team, side: match.sides[team], human: i === 0 && options.human !== false,
        tier: tiers[team], money: RULES.start, kills: 0, deaths: 0, assists: 0, hsKills: 0, damage: 0, rounds: 0, objectives: 0,
        primary: null, pistol: null, nades: { flash: 0, smoke: 0, he: 0 }, kit: false, c4: false, armor: 0, helmet: false,
        plant: 0, defuse: 0, shieldUntil: 0, spottedAt: [-9, -9], blindUntil: 0, blindFor: 0, tagAt: -9, tagged: 0, deadAt: 0,
        roundKills: 0, roundDamage: 0, hurtBy: {}, dealt: {}, taken: {}, hpSeen: 100, held: false, altHeld: false, cook: null,
        input: emptyInput(), loadout: null, lastHurtFrom: null, lastHurtAt: -9,
        // Online: `remote` is a friend whose movement and shots arrive over the wire; `absent` is an empty seat.
        remote: false, absent: false, skin: i % 3 });
      match.actors.push(a);
    }
    const actors = match.actors;

    // Shots and blades only ever look at living, unshielded enemies.
    world.targetsFor = p => actors.filter(q => q.team !== p.team && q.alive && q.shieldUntil <= match.t);

    const emit = e => {
      match.out.push(e);
      match.brain?.hear(e);
    };
    // Run one sim call on behalf of an actor, then settle whatever it caused.
    function act(a, fn) {
      const from = world.events.length;
      const result = fn();
      for (let i = from; i < world.events.length; i++) world.events[i].by ??= a;
      settle();
      return result;
    }
    function settle() {
      while (world.events.length) {
        const e = world.events.shift();
        if (e.type === 'shot') {
          const q = e.hit?.target;
          if (q) {
            q.tagAt = match.t; q.tagged = e.weapon === 'awp' ? .35 : .55;
            hurtBook(e.by, q, e.weapon);
          }
          if (!WEAPONS[e.weapon].silenced) e.by.spottedAt[1 - e.by.team] = match.t + 1.2 - .25;
          e.by.shieldUntil = 0;
          emit(e);
        } else if (e.type === 'stab') {
          if (e.hit) hurtBook(e.by, e.hit.target, 'knife');
          e.by.shieldUntil = 0;
          emit(e);
        } else if (e.type === 'kill') {
          const q = e.target, by = e.by;
          die(q, by, { weapon: e.weapon, head: e.zone === 'head', shot: lastShot });
        } else {
          if (e.type === 'boom') boom(e);
          emit(e);
        }
        if (e.type === 'shot') lastShot = e;
      }
    }
    let lastShot = null;

    function hurtBook(by, q, weapon) {
      const hp = Math.max(0, q.hp), done = q.hpSeen - hp;
      q.hpSeen = hp;
      if (done <= 0) return;
      q.lastHurtFrom = by; q.lastHurtAt = match.t;
      if (by === q) return;
      by.damage += done; by.roundDamage += done;
      q.hurtBy[by.id] = (q.hurtBy[by.id] || 0) + done;
      by.dealt[q.id] = (by.dealt[q.id] || 0) + done;
      q.taken[by.id] = (q.taken[by.id] || 0) + done;
      emit({ type: 'hurt', target: q, by, hp: done, weapon });
    }

    function die(q, by, info) {
      q.alive = false; q.hp = 0; q.deadAt = match.t; q.deaths++; q.held = q.altHeld = false; q.cook = null;
      q.plant = q.defuse = 0; q.scope = 0; q.restore = 0; q.reload = null;
      if (match.bomb.defuser === q) match.bomb.defuser = null;
      const credit = by && by !== q && by.team !== q.team ? by : null;
      let assist = null;
      if (credit) {
        credit.kills++; credit.roundKills++;
        if (info.head) credit.hsKills++;
        if (mode === 'defuse') pay(credit, WEAPONS[info.weapon]?.killReward ?? 300);
        else match.score[credit.team]++;
        for (const [id, done] of Object.entries(q.hurtBy)) {
          const helper = actors[id];
          if (done >= 41 && helper !== credit && helper.team !== q.team) { helper.assists++; assist = helper; break; }
        }
      }
      const shot = info.shot?.hit?.target === q ? info.shot : null;
      emit({ type: 'death', target: q, by: credit, assist, weapon: info.weapon, head: !!info.head,
        wall: !!shot?.thin, smoke: !!shot?.smoked, blind: !!shot?.blind, zone: shot?.hit.zone });
      if (mode === 'defuse') {
        const gun = q.primary || q.pistol;
        if (gun) dropWeapon(q, gun, false);
        if (q.c4) dropBomb(q);
        q.nades = { flash: 0, smoke: 0, he: 0 };
      } else q.respawnAt = match.t + RULES.respawn;
    }
    // Damage that is not a bullet: blasts.
    function blast(q, hp, by, weapon) {
      if (hp <= 0 || !q.alive || q.shieldUntil > match.t) return;
      q.hp -= hp;
      if (by) hurtBook(by, q, weapon);
      if (q.hp <= 0) die(q, by, { weapon, head: false });
    }
    function boom(e) {
      const by = e.by;
      if (e.kind === 'flash') {
        for (const q of actors) {
          if (!q.alive) continue;
          // Smoke between the eye and the burst hides it.
          if (Sim.smokeDepth(world, Sim.eyeAt(q), [e.x, e.y + .1, e.z], match.t) > NADE.block) continue;
          const seconds = Sim.flashTime(q, e.x, e.y, e.z);
          if (seconds > .05 && match.t + seconds > q.blindUntil) {
            q.blindUntil = match.t + seconds; q.blindFor = seconds;
            emit({ type: 'blind', target: q, seconds, by });
          }
        }
      }
      if (e.kind === 'he') {
        for (const q of actors) if (q.team !== by.team || q === by) blast(q, Sim.heDamage(q, e.x, e.y, e.z), by, 'he');
      }
    }

    // ------------------------------------------------ inventory
    const pay = (a, amount) => { a.money = clamp(a.money + amount, 0, RULES.cap); };
    const owns = (a, id) => id === 'knife' || a.primary === id || a.pistol === id || a.nades[id] > 0;
    const best = a => a.primary || a.pistol || 'knife';
    function equip(a, id) {
      if (!a.alive || !owns(a, id)) return false;
      a.cook = null;
      return act(a, () => Sim.switchTo(world, a, id, match.t));
    }
    // Put a weapon in the hands even if the id is already the current one (fresh round).
    function arm(a, id) {
      a.weapon = id === 'knife' ? best(a) : 'knife';
      const primary = a.primary, pistol = a.pistol;
      Sim.switchTo(world, a, id, match.t);
      a.primary = primary; a.pistol = pistol;
      world.events.length = 0;
    }
    function dropWeapon(a, id, toss = true) {
      const w = WEAPONS[id];
      if (!w || w.slot > 2 || (a.primary !== id && a.pistol !== id)) return false;
      const ahead = toss ? 1.4 : .3, x = a.x - Math.sin(a.yaw) * ahead, z = a.z - Math.cos(a.yaw) * ahead;
      const clear = Map3.floorY(x, z) !== null && !Map3.blocked(x, z, a.y, .2, .5, .5);
      match.drops.push({ no: ++match.dropId, id, x: clear ? x : a.x, z: clear ? z : a.z, y: Map3.floorY(clear ? x : a.x, clear ? z : a.z) ?? a.y,
        mag: a.inv[id].mag, reserve: a.inv[id].reserve, t: match.t, from: a.id });
      if (w.slot === 1) a.primary = null; else a.pistol = null;
      if (a.weapon === id && a.alive) { a.weapon = 'knife'; arm(a, best(a)); }
      return true;
    }
    function dropBomb(a) {
      a.c4 = false;
      Object.assign(match.bomb, { state: 'dropped', carrier: null, x: a.x, y: Map3.floorY(a.x, a.z) ?? a.y, z: a.z });
      emit({ type: 'bomb_dropped', by: a });
    }
    function drop(a) {
      if (mode !== 'defuse' || !a.alive) return false;
      if (a.weapon === 'knife' && a.c4) { dropBomb(a); a.noC4Until = match.t + 1; return true; }
      return dropWeapon(a, a.weapon);
    }
    function take(a, d) {
      const w = WEAPONS[d.id];
      match.drops.splice(match.drops.indexOf(d), 1);
      if (w.slot === 1) a.primary = d.id; else a.pistol = d.id;
      Object.assign(a.inv[d.id], { mag: d.mag, reserve: d.reserve, nextShot: 0 });
      if (a.weapon === 'knife' || w.slot === 1) equip(a, d.id);
      emit({ type: 'pickup', by: a, weapon: d.id });
    }
    // Walk over a weapon to fill an empty slot; `swap` (E) trades the one in that slot.
    function pickups(a) {
      if (mode !== 'defuse') return;
      const bomb = match.bomb;
      if (bomb.state === 'dropped' && a.side === 'T' && !(a.noC4Until > match.t) && Math.hypot(a.x - bomb.x, a.z - bomb.z) < 1.1 && Math.abs(a.y - bomb.y) < 1) {
        a.c4 = true; bomb.state = 'carried'; bomb.carrier = a;
        emit({ type: 'bomb_taken', by: a });
      }
      for (const d of match.drops) {
        if (Math.hypot(a.x - d.x, a.z - d.z) > 1.1 || Math.abs(a.y - d.y) > 1 || match.t - d.t < .8) continue;
        const slot = WEAPONS[d.id].slot === 1 ? a.primary : a.pistol;
        if (!slot) { take(a, d); return; }
      }
    }
    function swapNearest(a) {
      const d = match.drops.find(d => Math.hypot(a.x - d.x, a.z - d.z) < 1.6);
      if (!d) return false;
      const slot = WEAPONS[d.id].slot === 1 ? a.primary : a.pistol;
      if (slot) dropWeapon(a, slot);
      take(a, d);
      return true;
    }

    // ------------------------------------------------ buying
    const inSpawn = a => {
      const [x0, x1, z0, z1] = Map3.SPAWNS.ABOUT[a.side];
      return a.x >= x0 - 1.5 && a.x <= x1 + 1.5 && a.z >= z0 - 4 && a.z <= z1 + 4;
    };
    function canBuy(a) {
      if (!a.alive || match.phase === 'over') return false;
      if (mode === 'tdm') return true;
      const open = match.phase === 'freeze' || (match.phase === 'live' && match.t - match.liveAt < RULES.buyWindow);
      return open && inSpawn(a);
    }
    function price(a, id) {
      if (id === 'vest') return GEAR.vest;
      if (id === 'helmet') return a.armor >= 100 && !a.helmet ? GEAR.helmetOnly : GEAR.helmet;
      if (id === 'kit') return GEAR.kit;
      return WEAPONS[id].price;
    }
    // Why this cannot be bought right now, or '' if it can.
    function refusal(a, id) {
      if (!canBuy(a)) return '现在不能购买';
      const w = WEAPONS[id];
      if (id === 'vest' && a.armor >= 100) return '护甲已满';
      if (id === 'helmet' && a.armor >= 100 && a.helmet) return '护甲已满';
      if (id === 'kit' && (a.side !== 'CT' || a.kit || mode === 'tdm')) return a.kit ? '已有拆弹钳' : '仅防守方';
      if (!w && !GEAR[id]) return '未知物品';
      if (w?.kind === 'knife') return '自带';
      if (w?.kind === 'nade' && a.nades[id] >= w.max) return '携带已满';
      if (mode === 'defuse' && w && w.slot <= 2 && (a.primary === id || a.pistol === id)) return '已持有';
      if (mode === 'defuse' && a.money < price(a, id)) return '金钱不足';
      return '';
    }
    function buy(a, id) {
      if (refusal(a, id)) return false;
      const cost = price(a, id), w = WEAPONS[id];
      if (mode === 'defuse') pay(a, -cost);
      if (id === 'vest') a.armor = 100;
      else if (id === 'helmet') { a.armor = 100; a.helmet = true; }
      else if (id === 'kit') a.kit = true;
      else if (w.kind === 'nade') a.nades[id]++;
      else {
        const old = w.slot === 1 ? a.primary : a.pistol;
        if (old === id) Object.assign(a.inv[id], { mag: w.mag, reserve: w.reserve });
        else {
          if (old && mode === 'defuse') dropWeapon(a, old);
          if (w.slot === 1) a.primary = id; else a.pistol = id;
          Object.assign(a.inv[id], { mag: w.mag, reserve: w.reserve, nextShot: 0 });
          if (w.slot === 1 || !a.primary) { a.weapon = 'knife'; arm(a, id); emit({ type: 'draw', weapon: id, by: a }); }
        }
      }
      emit({ type: 'buy', by: a, item: id });
      return true;
    }

    // ------------------------------------------------ triggers
    // Left button (or a bot's fire). Guns fire at once on the press; grenades start to cook.
    function trigger(a, down, alpha = 1, at = match.t) {
      if (down && (!a.alive || match.phase === 'freeze' || match.phase === 'over')) return null;
      if (WEAPONS[a.weapon].kind === 'nade') {
        a.held = down;
        if (down) { a.cook ??= { at, full: false, lob: false }; a.cook.full = true; }
        return null;
      }
      const pressed = down && !a.held;
      a.held = down;
      return pressed ? act(a, () => Sim.press(world, a, at, alpha)) : null;
    }
    // Right button: scope, heavy stab, or the underhand lob.
    function alt(a, down, alpha = 1, at = match.t) {
      const nade = WEAPONS[a.weapon].kind === 'nade';
      const pressed = down && !a.altHeld;
      a.altHeld = down;
      if (!pressed || !a.alive || match.phase === 'freeze') return;
      if (nade) { a.cook ??= { at, full: false, lob: false }; a.cook.lob = true; return; }
      act(a, () => Sim.secondary(world, a, at, alpha));
    }
    function cooking(a) {
      const c = a.cook;
      if (!c) return;
      if (WEAPONS[a.weapon].kind !== 'nade' || a.nades[a.weapon] < 1) { a.cook = null; return; }
      // The pin needs a moment; the grenade leaves when both buttons are up.
      if (a.held || a.altHeld || match.t - c.at < NADE.prime || match.t < a.drawUntil) return;
      const kind = a.weapon, power = c.full && c.lob ? 'mid' : c.full ? 'full' : 'lob';
      a.cook = null;
      a.nades[kind]--;
      a.shieldUntil = 0;
      act(a, () => Sim.throwNade(world, a, kind, power, match.t));
      if (!a.nades[kind]) equip(a, best(a));
    }
    // A grenade a remote operator has already primed: it leaves the hand now, if they really carry one.
    function throwNow(a, kind, power) {
      if (!a.alive || match.phase === 'freeze' || match.phase === 'over' || !NADES.includes(kind) || !(a.nades[kind] > 0)) return false;
      if (!['full', 'mid', 'lob'].includes(power)) return false;
      if (a.weapon !== kind) equip(a, kind);
      a.nades[kind]--;
      a.shieldUntil = 0;
      act(a, () => Sim.throwNade(world, a, kind, power, match.t));
      if (!a.nades[kind]) equip(a, best(a));
      return true;
    }
    function reload(a) {
      if (a.alive) act(a, () => Sim.startReload(world, a, match.t));
    }

    // ------------------------------------------------ rounds
    function place(a, x, z, yaw) {
      const y = Map3.floorY(x, z) ?? 0;
      Object.assign(a, { x, y, z, px: x, py: y, pz: z, vx: 0, vy: 0, vz: 0, yaw, pitch: 0, onGround: true, crouch: 0, air: 0 });
    }
    function freshBody(a) {
      Object.assign(a, { hp: 100, hpSeen: 100, alive: true, reload: null, spray: 0, bloom: 0, scope: 0, restore: 0, boltUntil: 0,
        lastShot: -9, lastIndex: 0, viewKickAt: -9, buffered: -9, plant: 0, defuse: 0, hurtBy: {}, dealt: {}, taken: {},
        blindUntil: 0, blindFor: 0, tagged: 0, held: false, altHeld: false, cook: null, deadAt: 0, lastHurtFrom: null, c4: false,
        roundKills: 0, roundDamage: 0, spottedAt: [-9, -9], noC4Until: 0 });
      a.input = emptyInput();
    }
    function refillOwned(a) {
      for (const id of [a.primary, a.pistol]) if (id) Object.assign(a.inv[id], { mag: WEAPONS[id].mag, reserve: WEAPONS[id].reserve, nextShot: 0 });
    }
    function startRound() {
      match.round++;
      const swap = match.round === RULES.swapAfter + 1;
      if (swap) {
        match.sides.reverse();
        match.loss = [0, 0];
        emit({ type: 'swap' });
      }
      world.nades.length = world.smokes.length = 0;
      match.drops.length = 0;
      const seats = { T: 0, CT: 0 };
      for (const a of actors) {
        if (a.absent) { a.alive = false; a.c4 = false; continue; }
        const keep = a.alive && match.round > 1 && !swap;
        a.side = match.sides[a.team];
        if (swap) a.money = RULES.start;
        if (!keep) Object.assign(a, { primary: null, pistol: a.side === 'T' ? 'glock' : 'usp', armor: 0, helmet: false, kit: false,
          nades: { flash: 0, smoke: 0, he: 0 } });
        if (a.side === 'T') a.kit = false;
        a.pistol ??= a.side === 'T' ? 'glock' : 'usp';
        freshBody(a);
        refillOwned(a);
        const [x, z] = SPOTS[a.side][seats[a.side]++];
        place(a, x, z, a.side === 'T' ? 0 : Math.PI);
        arm(a, best(a));
        a.rounds++;
      }
      const attackers = actors.filter(a => a.side === 'T' && !a.absent);
      const carrier = attackers[Math.floor(rng() * attackers.length)];
      if (carrier) carrier.c4 = true;
      Object.assign(match.bomb, { state: carrier ? 'carried' : 'none', carrier: carrier || null, site: null, defuser: null, plantedAt: 0, warned: false });
      match.phase = 'freeze';
      match.phaseEnd = match.t + RULES.freeze;
      match.roundResult = null;
      emit({ type: 'round', round: match.round });
      match.brain?.roundStart();
    }
    function endRound(side, reason, hero = null) {
      if (match.phase === 'end' || match.phase === 'over') return;
      const team = match.sides.indexOf(side), lost = 1 - team;
      match.score[team]++;
      match.roundsBySide[side]++;
      const win = reason === 'bomb' || reason === 'defuse' ? RULES.winBomb : RULES.winElim;
      const loss = Math.min(RULES.lossMax, RULES.lossBase + RULES.lossStep * match.loss[lost]);
      for (const a of actors) {
        if (a.team === team) pay(a, win);
        else {
          pay(a, loss);
          if (a.side === 'T' && match.bomb.site) pay(a, RULES.plantTeam);
        }
      }
      match.loss[lost]++;
      match.loss[team] = Math.max(0, match.loss[team] - 1);
      const winners = actors.filter(a => a.team === team);
      const mvp = hero && hero.team === team ? hero
        : winners.reduce((m, a) => a.roundKills * 100 + a.roundDamage > m.roundKills * 100 + m.roundDamage ? a : m);
      match.roundResult = { side, team, reason, mvp, kills: mvp.roundKills, damage: mvp.roundDamage };
      match.phase = 'end';
      match.phaseEnd = match.t + RULES.endPause;
      emit({ type: 'round_end', ...match.roundResult });
      match.brain?.roundEnd(match.roundResult);
      if (match.score[team] >= RULES.winRounds) finish(team);
    }
    function finish(team) {
      match.phase = 'over';
      match.winner = team;
      for (const a of actors) a.held = a.altHeld = false;
      emit({ type: 'match_end', winner: team });
    }

    // ------------------------------------------------ the bomb
    const siteAt = (x, z) => Object.keys(Map3.PLANT).find(k => {
      const [x0, x1, z0, z1] = Map3.PLANT[k];
      return x >= x0 && x <= x1 && z >= z0 && z <= z1;
    }) || null;
    const beepEvery = left => Math.max(.12, 1.0 * Math.pow(Math.max(0, left) / RULES.fuse, .8));
    function bombStep(dt) {
      const bomb = match.bomb;
      if (match.phase === 'live' && bomb.state === 'carried') {
        const a = bomb.carrier, site = siteAt(a.x, a.z);
        if (a.alive && a.input.use && site && a.onGround && Math.hypot(a.vx, a.vz) < .6) {
          if (!a.plant) emit({ type: 'planting', by: a });
          a.plant += dt;
          if (a.plant >= RULES.plant) {
            a.plant = 0; a.c4 = false; a.objectives++;
            Object.assign(bomb, { state: 'planted', carrier: null, site, x: a.x, y: a.y, z: a.z, plantedAt: match.t, beepAt: match.t });
            match.plants[site]++;
            pay(a, RULES.plantBonus);
            match.phase = 'planted';
            match.planter = a;
            emit({ type: 'planted', by: a, site });
          }
        } else a.plant = 0;
      }
      if (match.phase !== 'planted') return;
      const left = RULES.fuse - (match.t - bomb.plantedAt);
      if (match.t >= bomb.beepAt) {
        bomb.beepAt = match.t + beepEvery(left);
        emit({ type: 'beep', x: bomb.x, y: bomb.y, z: bomb.z, left });
      }
      if (!bomb.warned && left <= 10) { bomb.warned = true; emit({ type: 'bomb_warning' }); }
      // One defuser at a time: stand by it, hold E, do not move.
      const able = a => a.alive && a.side === 'CT' && a.input.use && a.onGround && Math.hypot(a.x - bomb.x, a.z - bomb.z) < 1.5
        && Math.abs(a.y - bomb.y) < 1.2;
      if (bomb.defuser && !able(bomb.defuser)) { bomb.defuser.defuse = 0; bomb.defuser = null; }
      if (!bomb.defuser) {
        bomb.defuser = actors.find(able) || null;
        if (bomb.defuser) emit({ type: 'defusing', by: bomb.defuser });
      }
      const who = bomb.defuser;
      if (who) {
        who.defuse += dt;
        if (who.defuse >= (who.kit ? RULES.kitDefuse : RULES.defuse)) {
          who.defuse = 0; who.objectives++;
          bomb.state = 'defused'; bomb.defuser = null;
          emit({ type: 'defused', by: who });
          endRound('CT', 'defuse', who);
          return;
        }
      }
      if (left <= 0) {
        bomb.state = 'exploded';
        emit({ type: 'explode', x: bomb.x, y: bomb.y, z: bomb.z });
        const sigma = RULES.blastRadius / 3;
        for (const q of actors) {
          const d = Math.hypot(q.x - bomb.x, q.y - bomb.y, q.z - bomb.z);
          if (d <= RULES.blastRadius) blast(q, Math.round(RULES.blast * Math.exp(-d * d / (2 * sigma * sigma))), null, 'c4');
        }
        endRound('T', 'bomb', match.planter);
      }
    }
    function judge() {
      const alive = side => actors.some(a => a.side === side && a.alive);
      if (match.phase === 'live') {
        if (!alive('T')) endRound('CT', 'elimination');
        else if (!alive('CT')) endRound('T', 'elimination');
        else if (match.t >= match.phaseEnd) endRound('CT', 'time');
      } else if (match.phase === 'planted') {
        if (!alive('CT')) endRound('T', 'elimination');
      }
    }

    // ------------------------------------------------ deathmatch
    function safestSpot(a) {
      const foes = actors.filter(q => q.team !== a.team && q.alive);
      let pick = TDM_SPOTS[0], score = -Infinity;
      for (const [x, z] of TDM_SPOTS) {
        const y = (Map3.floorY(x, z) ?? 0) + 1.5;
        let near = 60, seen = 0;
        for (const q of foes) {
          const d = Math.hypot(q.x - x, q.z - z);
          near = Math.min(near, d);
          if (!seen && d < 45 && Map3.visible([x, y, z], Sim.eyeAt(q))) seen = 1;
        }
        const mates = actors.some(q => q !== a && q.alive && Math.hypot(q.x - x, q.z - z) < 1.5);
        const value = near - seen * 40 - (mates ? 20 : 0) + rng() * 4;
        if (value > score) { score = value; pick = [x, z]; }
      }
      return pick;
    }
    function respawn(a) {
      freshBody(a);
      const [x, z] = safestSpot(a);
      place(a, x, z, yawTo(x, z, 0, 0));
      a.armor = 100; a.helmet = true;
      const chosen = a.human ? a.loadout : null;
      if (!chosen) {
        const roll = rng();
        a.primary = roll < .45 ? 'ak' : roll < .88 ? 'm4' : 'awp';
        a.pistol = rng() < .6 ? 'usp' : 'deagle';
        a.nades = { flash: a.tier === 'rookie' ? 0 : 1, smoke: a.tier === 'elite' ? 1 : 0, he: a.tier === 'rookie' ? 0 : 1 };
        if (a.human) { a.primary = a.side === 'T' ? 'ak' : 'm4'; a.pistol = 'usp'; a.nades = { flash: 1, smoke: 1, he: 1 }; }
      } else Object.assign(a, { primary: chosen.primary, pistol: chosen.pistol, nades: { ...chosen.nades } });
      refillOwned(a);
      arm(a, best(a));
      a.shieldUntil = match.t + RULES.shield;
      emit({ type: 'spawn', by: a });
    }
    function tdmStep() {
      for (const a of actors) {
        if (!a.alive && !a.absent && match.t >= a.respawnAt) respawn(a);
        if (a.alive && a.human) a.loadout = { primary: a.primary, pistol: a.pistol, nades: { ...a.nades } };
      }
      const [x, y] = match.score;
      if (x >= RULES.tdmKills || y >= RULES.tdmKills || match.t >= match.tdmEnd) finish(x >= y ? 0 : 1);
    }

    // ------------------------------------------------ spotting (radar and name tags)
    function sees(from, q) {
      const eye = Sim.eyeAt(from), head = [q.x, Sim.headCentre(q), q.z], chest = [q.x, q.y + 1.1 - q.crouch * .3, q.z];
      for (const to of [head, chest, [q.x, q.y + .25, q.z]]) {
        if (Map3.visible(eye, to) && Sim.smokeDepth(world, eye, to, match.t) <= NADE.block) return true;
      }
      return false;
    }
    function inView(from, q, half = 55) {
      const dx = q.x - from.x, dz = q.z - from.z, d = Math.hypot(dx, dz) || 1;
      return (-Math.sin(from.yaw) * dx - Math.cos(from.yaw) * dz) / d >= Math.cos(half * RAD);
    }
    function spot() {
      for (const q of actors) {
        if (!q.alive) continue;
        for (const a of actors) {
          if (a.team !== q.team && a.alive && a.blindUntil <= match.t && inView(a, q) && sees(a, q)) {
            q.spottedAt[a.team] = match.t;
            break;
          }
        }
      }
    }
    // Is this enemy on the given team's radar right now?
    const spotted = (q, team) => q.team === team || match.t - q.spottedAt[team] < .25;

    // ------------------------------------------------ the tick
    function tick(dt = M.TICK) {
      if (match.phase === 'over') return;
      match.t += dt;
      const t = match.t;
      if (mode === 'defuse') {
        if (match.phase === 'freeze' && t >= match.phaseEnd) {
          match.phase = 'live'; match.liveAt = t; match.phaseEnd = t + RULES.round;
          emit({ type: 'live' });
        } else if (match.phase === 'end' && t >= match.phaseEnd) startRound();
      }
      match.brain?.think(t);
      for (const a of actors) {
        if (!a.alive) continue;
        if (a.remote) {
          // Already moved and fired by its owner; only the things the host keeps run here.
          act(a, () => Sim.update(world, a, t, false, 1));
          pickups(a);
          continue;
        }
        if (!a.human) match.brain?.act(a, dt);
        const still = match.phase === 'freeze' || a.plant > 0 || a.defuse > 0;
        const input = still ? { ...a.input, f: false, b: false, l: false, r: false, jump: false } : a.input;
        act(a, () => Sim.step(world, a, input, t, dt));
        const cleared = a.human || !match.brain || match.brain.mayFire(a);
        // A semi-automatic click waiting on its cadence is dropped too once the target is out of sight.
        if (!cleared) a.buffered = -9;
        const fire = a.held && match.phase !== 'freeze' && cleared;
        act(a, () => Sim.update(world, a, t, fire, 1));
        cooking(a);
        pickups(a);
      }
      const from = world.events.length;
      Sim.stepNades(world, t, dt);
      if (world.events.length > from) settle();
      if (mode === 'defuse') { bombStep(dt); judge(); } else tdmStep();
      if (t >= match.spotAt) { match.spotAt = t + .125; spot(); }
    }

    // Town score: kills, headshots, assists, objectives and the win, at most 3000 outside defusal.
    function townScore(a) {
      const base = a.kills * 100 + a.hsKills * 50 + a.assists * 30 + a.objectives * 150 + (match.winner === a.team ? 500 : 0);
      return mode === 'defuse' ? base : Math.min(3000, base);
    }

    function start() {
      if (mode === 'tdm') {
        match.phase = 'live'; match.liveAt = match.t; match.tdmEnd = match.t + RULES.tdmTime; match.round = 1;
        match.bomb.state = 'none';
        for (const a of actors) { a.alive = false; a.respawnAt = 0; }
        for (const a of actors) if (!a.absent) respawn(a);
        match.brain?.roundStart();
      } else startRound();
    }

    return Object.assign(match, { start, tick, trigger, alt, reload, equip, drop, swapNearest, buy, refusal, price, canBuy, owns,
      best, emit, throwNow, inSpawn, spotted, sees, inView, townScore, siteAt, beepEvery, act, endRound, finish, dropBomb, dropWeapon, take, pay });
  }

  globalThis.ArenaMatch = Object.freeze({ RULES, GEAR, SPOTS, TDM_SPOTS, create });
})();
