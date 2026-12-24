/* 「砂城」 bots. They play through the same input object, triggers, ammo, speed and sight as a person:
   8 Hz thinking (staggered), aim and fingers every tick. No DOM. */
(() => {
  'use strict';
  const Map3 = globalThis.ArenaMap, Sim = globalThis.ArenaSim, { MOVE: M, WEAPONS, NADE, RAD } = globalThis.ArenaTune;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const yawTo = (ax, az, bx, bz) => Math.atan2(-(bx - ax), -(bz - az));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

  // react s, error deg, spray control, turn stiffness, counter-strafes, utility
  const TIERS = Object.freeze({
    rookie: Object.freeze({ zh: '新兵', react: .52, error: 3.2, spray: .25, turn: 8, counter: .25, utility: 0 }),
    veteran: Object.freeze({ zh: '老练', react: .32, error: 1.5, spray: .6, turn: 13, counter: .85, utility: 1 }),
    elite: Object.freeze({ zh: '精英', react: .21, error: .7, spray: .85, turn: 19, counter: 1, utility: 2 }),
  });

  // ------------------------------------------------------------ the nav graph
  const NODES = `tsW -8 31|tsM 0 30|tsE 8 31|tgW -4.3 27.6|tgE 4.3 27.6|topW -4.3 24.5|topE 4.3 24.5|top 0 20|doorS 0 15.6|doorN 0 12.4
    |mid1 0 8|mid2 -2.4 2|mid3 -2.4 -5|mid4 0 -10|mid5 2 1|st0 3 7|st1 7 7|cat1 11 7|cat2 11 0|cat3 11 -7|cata1 13 -8|cata2 17 -8
    |al1 14 31.5|al2 22 31.5|al3 31.5 31.5|lg5 32 26|lg4 31.5 20|lg3 32 13|lg2 32 6|lg1 32 1
    |a1 19.5 -18|a2 25 -15|a3 31.5 -18|a4 35.5 -17|a5 20 -12|a6 25 -12|a7 32 -13|a8 23 -5|a9 28 -5|a10 32.5 -3|a11 19.5 -2|a12 25 0|a13 31 -1|a14 36 -9
    |ramp0 28.8 -18.5|ramp1 28.5 -23|ramp2 27 -28|cta1 27 -31|cta2 20 -31|cta3 14 -31|cs 0 -30.5|csW -8 -31|csE 8 -31
    |gapE 5.35 -23.5|gapW -5.35 -23.5|gnE 5.35 -27|gnW -5.35 -27|cm2 0 -20|cm1 0 -15
    |bl1 -14 31|bl2 -22 31|bl3 -31.5 31|t1 -31.5 27|t2 -31.5 20|t3 -31.5 14|t4 -30 11.5|t5 -24.5 11.5|t6 -24.5 7|t7 -24.5 2.5
    |b1 -29 1|b2 -36 0|b3 -22 -4|b4 -18 -5|b5 -23 -11|b6 -32 -4|b7 -35.5 -11|b8 -31 -12|b9 -24 -15|b10 -19 -12|b11 -32 -18|b12 -27 -18|b13 -20 -18|b14 -35.5 -19
    |cn1 -14 -5|cn2 -9 -5|cn3 -5 -5|cb1 -14 -31|cb2 -22 -31|cb3 -27 -31|bb1 -27 -25|bb2 -27 -21`
    .split('|').map((entry, id) => {
      const [name, x, z] = entry.trim().split(/\s+/);
      return Object.freeze({ id, name, x: +x, z: +z });
    });
  const byName = Object.fromEntries(NODES.map(n => [n.name, n]));

  // Can a player walk the straight line a -> b?
  function walkable(ax, az, bx, bz) {
    const length = Math.hypot(bx - ax, bz - az), steps = Math.max(1, Math.ceil(length / .3));
    let y = Map3.floorY(ax, az);
    if (y === null) return false;
    for (let i = 1; i <= steps; i++) {
      const x = ax + (bx - ax) * i / steps, z = az + (bz - az) * i / steps, floor = Map3.floorY(x, z);
      if (floor === null || Math.abs(floor - y) > .34 || Map3.blocked(x, z, floor, .39, M.height, M.stepUp)) return false;
      y = floor;
    }
    return true;
  }
  let links = null;
  function graph() {
    if (links) return links;
    links = NODES.map(() => []);
    for (let i = 0; i < NODES.length; i++) for (let j = i + 1; j < NODES.length; j++) {
      const a = NODES[i], b = NODES[j], d = dist(a, b);
      if (d > 15 || !walkable(a.x, a.z, b.x, b.z)) continue;
      links[i].push([j, d]); links[j].push([i, d]);
    }
    return links;
  }
  function nearestNode(x, z) {
    const order = NODES.map(n => [Math.hypot(n.x - x, n.z - z), n]).sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < 8; i++) if (walkable(x, z, order[i][1].x, order[i][1].z)) return order[i][1];
    return order[0][1];
  }
  // A* over the nodes; `danger[i]` adds metres for places where teammates just died.
  function route(from, to, danger) {
    const link = graph(), cost = new Array(NODES.length).fill(Infinity), back = new Array(NODES.length).fill(-1);
    const open = new Set([from.id]);
    cost[from.id] = 0;
    while (open.size) {
      let pick = -1, low = Infinity;
      for (const i of open) { const f = cost[i] + dist(NODES[i], to); if (f < low) { low = f; pick = i; } }
      if (pick === to.id) break;
      open.delete(pick);
      for (const [next, d] of link[pick]) {
        const value = cost[pick] + d + (danger?.[next] || 0);
        if (value < cost[next]) { cost[next] = value; back[next] = pick; open.add(next); }
      }
    }
    if (to.id !== from.id && back[to.id] < 0) return [to];
    const path = [];
    for (let i = to.id; i >= 0; i = i === from.id ? -1 : back[i]) path.push(NODES[i]);
    return path.reverse();
  }

  // ------------------------------------------------------------ tagged places: [node, look x, look z]
  const CT_HOLDS = [['a4', 31.5, 5], ['a5', 15, -8], ['cm2', 0, 8], ['b10', -24.5, 5], ['b7', -24.5, 3]];
  const CT_ALT = [['a2', 32, 2], ['a3', 17, -8], ['cm1', -4, -5], ['b12', -24.5, 3], ['b9', -16, -5]];
  const POST = {
    A: [['lg1', 27, -23], ['a11', 30, -19], ['a14', 18, -8], ['lg2', 29, -16], ['cata2', 28, -23]],
    B: [['t7', -24, -14], ['b2', -27, -22], ['b6', -16, -5], ['b1', -20, -18], ['cn1', -30, -11]],
  };
  const PLANT_SPOT = { A: [[25.5, -12.5], [31, -13], [27, -6]], B: [[-24, -10], [-30, -11], [-27, -4]] };
  // Where each attack plan gathers, and where it goes, per attacker.
  const PLANS = {
    A: { site: 'A', stage: [['lg3', 32, 2], ['lg4', 32, 2], ['lg2', 31, -10], ['cat2', 15, -9], ['cat1', 11, -7]], wait: 9 },
    B: { site: 'B', stage: [['t6', -24, -10], ['t5', -24.5, 4], ['t6', -30, -10], ['t4', -24.5, 4], ['doorS', 0, -12]], wait: 9 },
    mid: { site: null, stage: [['doorS', 0, -15], ['top', 0, -15], ['st1', 11, 0], ['mid3', -9, -5], ['mid1', 0, -15]], wait: 10 },
    default: { site: null, stage: [['lg3', 32, 2], ['doorS', 0, -15], ['cat2', 15, -9], ['t5', -24.5, 4], ['t3', -24.5, 4]], wait: 24 },
  };
  const ENTRY = {
    A: [['a7', 20, -17], ['a12', 20, -10], ['a9', 29, -20], ['a5', 28, -22], ['a13', 34, -16]],
    B: [['b5', -19, -12], ['b1', -18, -5], ['b8', -27, -18], ['b6', -16, -5], ['b3', -19, -12]],
  };
  // Grenade lineups: where to stand, what to cover.
  const SMOKES = { T: { A: [['lg2', 34.5, -15], ['cata1', 21, -14]], B: [['t6', -19, -11], ['t7', -18, -5]] }, CT: { A: [['a7', 32, 1]], B: [['b5', -24.5, 3]] } };
  const FLASHES = { A: [['lg2', 29, -8], ['cata1', 22, -9]], B: [['t7', -25, -6], ['t6', -24, -3]] };
  const reach = id => id === 'knife' ? 8 : WEAPONS[id].slot === 2 ? 32 : id === 'awp' ? 120 : 48;
  const siteOf = (x, z) => z < 8 && x > 17 ? 'A' : z < 10 && x < -15 ? 'B' : null;

  function create(match, options = {}) {
    let seed = (options.seed || 1) * 2654435761 >>> 0 || 7;
    const rng = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const world = match.world, actors = match.actors;
    const danger = [new Array(NODES.length).fill(0), new Array(NODES.length).fill(0)];
    const team = [0, 1].map(() => ({ plan: 'A', site: 'A', goAt: 0, gone: false, lost: null, alerts: { A: [], B: [] }, rotate: null }));
    const teamOf = side => team[match.sides.indexOf(side)];

    function mind(a, i) {
      return { tier: TIERS[a.tier] || TIERS.veteran, nextThink: match.t + i * .0125, state: 'rotate', target: null, visible: false,
        memory: null, heard: null, reactAt: 0, seenSince: 0, path: [], goal: null, look: null, stay: false, use: false,
        vyaw: 0, vpitch: 0, errYaw: 0, errPitch: 0, errAt: 0, burst: 0, restUntil: 0, strafe: 1, strafeUntil: 0, task: null,
        probe: { x: a.x, z: a.z, t: match.t }, unstickUntil: 0, breakUntil: 0, anchor: null, roamUntil: 0, holdSince: 0, tossAt: 0, slot: i % 5 };
    }
    for (const a of actors) a.bot = mind(a, a.id);

    function setGoal(a, x, z) {
      const b = a.bot;
      if (b.goal && Math.hypot(b.goal.x - x, b.goal.z - z) < .6 && (b.path.length || Math.hypot(a.x - x, a.z - z) < .7)) return;
      b.goal = { x, z };
      if (walkable(a.x, a.z, x, z)) { b.path = [b.goal]; return; }
      const nodes = route(nearestNode(a.x, a.z), nearestNode(x, z), danger[a.team]);
      b.path = [...nodes.map(n => ({ x: n.x + (rng() - .5) * .3, z: n.z + (rng() - .5) * .3 })), b.goal];
    }
    function station(a, spot, state = 'hold') {
      const [name, lx, lz] = spot, n = byName[name];
      setGoal(a, n.x, n.z);
      a.bot.look = [lx, lz];
      a.bot.stay = true;
      a.bot.state = state;
    }

    // ------------------------------------------------ grenades
    // Search a throw from where the bot stands that lands near (tx, tz).
    function solve(a, kind, tx, tz) {
      const yaw = yawTo(a.x, a.z, tx, tz), ty = (Map3.floorY(tx, tz) ?? 0) + .6;
      const stand = { x: a.x, y: a.y, z: a.z, px: a.x, py: a.y, pz: a.z, crouch: 0, vx: 0, vy: 0, vz: 0, yaw, pitch: 0 };
      let best = null;
      for (const power of ['full', 'mid', 'lob']) for (let pitch = -.1; pitch <= .95; pitch += .15) {
        stand.pitch = pitch;
        const n = Sim.launch(kind, stand, power, 0);
        for (let t = 0; !Sim.due(n, t) && t < 3.1; t += 1 / 32) Sim.fly(n, 1 / 32);
        const miss = Math.hypot(n.x - tx, n.z - tz) + Math.abs(n.y - ty) * .5;
        if (!best || miss < best.miss) best = { yaw, pitch, power, miss };
        if (miss < 1.2) return best;
      }
      return best;
    }
    function toss(a, kind, tx, tz, within) {
      const b = a.bot;
      if (b.task || !a.nades[kind] || match.t < b.tossAt) return false;
      b.tossAt = match.t + 6;
      const aim = solve(a, kind, tx, tz);
      if (!aim || aim.miss > within) return false;
      b.task = { kind, ...aim, phase: 'draw', until: match.t + 3 };
      match.equip(a, kind);
      return true;
    }

    // ------------------------------------------------ buying
    function shop(a) {
      const mates = actors.filter(q => q.team === a.team), rich = mates.filter(q => q.money >= 3400 || q.primary).length;
      const lastBefore = match.round === 6 || match.round === 12, pistol = a.money <= 800;
      const buy = id => match.buy(a, id);
      if (pistol) {
        if (rng() < .65) buy('vest'); else if (a.tier !== 'rookie') { buy('flash'); if (a.side === 'CT') buy('kit'); }
        return;
      }
      // Save together: buy rifles only when most of the team can, or when there is nothing to save for.
      if (!a.primary && rich < 3 && !lastBefore && match.round !== 7) {
        if (a.money > 4400) buy('vest');
        else if (a.money > 2600 && rng() < .5) buy('deagle');
        return;
      }
      if (!a.primary) {
        const awper = mates.some(q => q.primary === 'awp');
        if (!awper && a.money >= 5750 && a.bot.slot === 2) buy('awp');
        else if (!buy(a.side === 'T' ? 'ak' : 'm4') && a.money >= 700) buy('deagle');
      }
      if (a.money >= 1000 || (a.armor >= 100 && a.money >= 350)) buy('helmet'); else buy('vest');
      if (a.side === 'CT') buy('kit');
      const skill = a.bot.tier.utility;
      if (skill > 0) { buy('flash'); if (rng() < .5) buy('he'); }
      if (skill > 1) { buy('smoke'); buy('flash'); }
    }

    // ------------------------------------------------ rounds
    function roundStart() {
      for (const a of actors) a.bot = mind(a, a.id);
      for (const d of danger) d.fill(0);
      for (let i = 0; i < 2; i++) {
        const side = match.sides[i], tm = team[i];
        tm.alerts = { A: [], B: [] };
        tm.rotate = null;
        tm.gone = false;
        if (side === 'T') {
          const names = ['A', 'B', 'mid', 'default'], weight = { A: 3, B: 3, mid: 2, default: 2 };
          if (tm.lost) weight[tm.lost] *= .4;
          let roll = rng() * names.reduce((s, n) => s + weight[n], 0);
          tm.plan = names.find(n => (roll -= weight[n]) <= 0) || 'A';
          tm.site = PLANS[tm.plan].site || (rng() < .5 ? 'A' : 'B');
          tm.goAt = match.t + 8 + PLANS[tm.plan].wait + 8 + rng() * 6;
        } else tm.swapped = rng() < .5;
      }
      if (match.mode === 'defuse') for (const a of actors) if (!a.human && !a.absent) shop(a);
    }
    function roundEnd(result) {
      for (let i = 0; i < 2; i++) team[i].lost = match.sides[i] === 'T' && result.side !== 'T' ? team[i].plan : null;
    }

    // ------------------------------------------------ hearing and events
    function alert(tm, site, x, z) {
      const list = tm.alerts[site];
      while (list.length && match.t - list[0].t > 6) list.shift();
      if (!list.some(e => Math.hypot(e.x - x, e.z - z) < 3)) list.push({ x, z, t: match.t });
    }
    function hear(e) {
      if (e.type === 'death') {
        const q = e.target, node = nearestNode(q.x, q.z);
        danger[q.team][node.id] += 8;
        for (const [j] of graph()[node.id]) danger[q.team][j] += 3;
        return;
      }
      if (e.type === 'shot' && e.by.bot) e.by.bot.burst--;
      const range = e.type === 'step' ? 18 : e.type === 'shot' ? (WEAPONS[e.weapon].silenced ? 20 : 45)
        : e.type === 'planting' || e.type === 'defusing' ? 25 : 0;
      if (!range || !e.by) return;
      for (const a of actors) {
        if (a.human || !a.alive || a.team === e.by.team || dist(a, e.by) > range) continue;
        a.bot.heard = { x: e.by.x, z: e.by.z, y: e.by.y, t: match.t };
        const site = siteOf(e.by.x, e.by.z);
        if (site && a.side === 'CT') alert(team[a.team], site, e.by.x, e.by.z);
      }
    }

    // ------------------------------------------------ sight
    function perceive(a) {
      const b = a.bot;
      if (a.blindUntil > match.t) { b.visible = false; return; }
      let pick = null, score = Infinity;
      for (const q of actors) {
        if (q.team === a.team || !q.alive || q.shieldUntil > match.t) continue;
        const d = dist(a, q);
        // Someone who has just hurt us is noticed even from behind.
        const felt = a.lastHurtFrom === q && match.t - a.lastHurtAt < .6;
        if (!(felt || d < 1.8 || match.inView(a, q)) || !match.sees(a, q)) continue;
        const value = d - (q === b.target ? 6 : 0);
        if (value < score) { score = value; pick = q; }
      }
      if (pick) {
        if (pick !== b.target || !b.visible) {
          if (pick !== b.target || !b.memory || match.t - b.memory.t > .8) {
            b.seenSince = match.t;
            const surprised = !b.memory || match.t - b.memory.t > 2;
            b.reactAt = match.t + b.tier.react * (.85 + rng() * .3) * (surprised ? 1 : .7);
            b.burst = 0;
          }
        }
        b.target = pick;
        b.memory = { q: pick, x: pick.x, y: pick.y, z: pick.z, t: match.t };
        const site = siteOf(pick.x, pick.z);
        if (site && a.side === 'CT') alert(team[a.team], site, pick.x, pick.z);
      }
      b.visible = !!pick;
    }

    // ------------------------------------------------ where to be
    function objective(a) {
      const b = a.bot, tm = team[a.team], bomb = match.bomb;
      b.use = false;
      if (match.mode === 'tdm') {
        const contact = b.heard && match.t - b.heard.t < 3 ? b.heard : b.memory && match.t - b.memory.t < 5 ? b.memory : null;
        if (contact) { setGoal(a, contact.x, contact.z); b.stay = false; b.look = [contact.x, contact.z]; b.state = 'rotate'; }
        else if (match.t > b.roamUntil || !b.path.length) {
          // Head towards where the other team tends to be.
          const foes = actors.filter(q => q.team !== a.team && q.alive);
          const near = foes.length && rng() < .6 ? foes[Math.floor(rng() * foes.length)] : NODES[Math.floor(rng() * NODES.length)];
          const n = nearestNode(near.x, near.z);
          setGoal(a, n.x, n.z);
          b.roamUntil = match.t + 8 + rng() * 6; b.stay = false; b.look = null; b.state = 'rotate';
        }
        return;
      }
      const alive = side => actors.filter(q => q.side === side && q.alive);
      if (a.side === 'T') {
        if (bomb.state === 'dropped') {
          const nearest = alive('T').filter(q => !q.human).reduce((m, q) => !m || dist(q, bomb) < dist(m, bomb) ? q : m, null);
          if (nearest === a) { setGoal(a, bomb.x, bomb.z); b.stay = false; b.look = null; b.state = 'rotate'; return; }
        }
        if (match.phase === 'planted') { station(a, POST[bomb.site][b.slot]); return; }
        const plan = PLANS[tm.plan];
        if (!tm.gone) {
          const waiting = alive('T'), ready = waiting.filter(q => !q.human && !q.bot.path.length).length;
          if (match.t >= tm.goAt || (match.phase === 'live' && ready >= Math.min(4, waiting.length) && match.t - match.liveAt > plan.wait)) {
            tm.gone = true;
            if (tm.plan === 'default') tm.site = tm.alerts.A.length > tm.alerts.B.length ? 'B' : rng() < .5 ? 'A' : 'B';
          }
        }
        const contested = match.t - match.liveAt > 55;
        if (!tm.gone && !contested) { station(a, plan.stage[b.slot]); return; }
        if (b.tier.utility > 1 && match.t - match.liveAt < 60) {
          const lineup = SMOKES.T[tm.site][b.slot];
          if (lineup && a.nades.smoke && dist(a, byName[lineup[0]]) < 9) toss(a, 'smoke', lineup[1], lineup[2], 4);
        }
        if (b.tier.utility > 0 && a.nades.flash) {
          const lineup = FLASHES[tm.site][b.slot % 2];
          if (dist(a, byName[lineup[0]]) < 5) toss(a, 'flash', lineup[1], lineup[2], 5);
        }
        // HE goes into the site from the same spots, on whoever is likely to be holding it.
        if (b.tier.utility > 0 && a.nades.he && !a.nades.flash) {
          const lineup = FLASHES[tm.site][b.slot % 2];
          if (dist(a, byName[lineup[0]]) < 6) toss(a, 'he', lineup[1], lineup[2], 6);
        }
        if (a.c4) {
          const spots = PLANT_SPOT[tm.site], spot = spots[(match.round + tm.site.charCodeAt(0)) % spots.length];
          setGoal(a, spot[0], spot[1]);
          b.stay = true; b.look = null; b.state = 'rotate';
          if (match.siteAt(a.x, a.z) === tm.site && Math.hypot(a.x - spot[0], a.z - spot[1]) < 2.2) { b.use = true; b.state = 'plant'; b.path = []; }
          return;
        }
        // Escort the bomb in, then hold the site.
        station(a, ENTRY[tm.site][b.slot], 'hold');
        return;
      }
      // Defenders
      if (match.phase === 'planted') {
        const cts = alive('CT'), ts = alive('T').length, left = match.phaseEnd !== undefined ? 40 - (match.t - bomb.plantedAt) : 0;
        const need = a.kit ? 5 : 10;
        const travel = dist(a, bomb) / 4.2;
        if ((left < travel + need - .2) || (cts.length === 1 && ts >= 3)) { station(a, ['cs', 0, -10]); b.state = 'save'; return; }
        const bots = cts.filter(q => !q.human);
        const lead = bots.reduce((m, q) => !m || dist(q, bomb) - (q.kit ? 8 : 0) < dist(m, bomb) - (m.kit ? 8 : 0) ? q : m, null);
        if (lead === a) {
          setGoal(a, bomb.x, bomb.z);
          b.stay = true; b.look = null; b.state = 'rotate';
          const clear = !b.memory || match.t - b.memory.t > 1.2;
          if (Math.hypot(a.x - bomb.x, a.z - bomb.z) < 1.3 && (clear || left < need + 2.5 || a.defuse > 0 && a.defuse > need * .5)) { b.use = true; b.state = 'defuse'; b.path = []; }
          else if (b.tier.utility > 1 && a.nades.smoke && dist(a, bomb) < 8) toss(a, 'smoke', bomb.x, bomb.z, 3);
        } else {
          const spots = POST[bomb.site === 'A' ? 'A' : 'B'];
          const [name] = bomb.site === 'A' ? ['a2', 'a3', 'a5', 'a6', 'a1'].slice(b.slot) : ['b9', 'b5', 'b10', 'b12', 'b8'].slice(b.slot);
          station(a, [name, bomb.x, bomb.z]);
          void spots;
        }
        return;
      }
      // Rotate on what the team has heard and seen.
      const pressure = site => tm.alerts[site].filter(e => match.t - e.t < 6).length;
      const carrierSeen = bomb.carrier && bomb.carrier.spottedAt[a.team] > match.t - 2 ? siteOf(bomb.carrier.x, bomb.carrier.z) : null;
      const hot = carrierSeen || (pressure('A') > pressure('B') && pressure('A') >= 2 ? 'A' : pressure('B') >= 2 ? 'B' : null);
      if (hot) tm.rotate = { site: hot, until: match.t + 10 };
      const slot = tm.swapped ? [1, 0, 2, 4, 3][b.slot] : b.slot;
      let spot = (match.round % 3 === 0 ? CT_ALT : CT_HOLDS)[slot];
      if (tm.rotate && match.t < tm.rotate.until) {
        const movers = tm.rotate.site === 'A' ? [2, 3] : [2, 1];
        if (movers.includes(slot)) spot = tm.rotate.site === 'A' ? ['a6', 31, 0] : ['b13', -24.5, 3];
      }
      station(a, spot);
      if (b.tier.utility > 1 && a.nades.smoke && pressure(siteOf(a.x, a.z) || 'A') >= 2) {
        const lineup = SMOKES.CT[siteOf(a.x, a.z) || 'A'][0];
        toss(a, 'smoke', lineup[1], lineup[2], 4);
      }
    }

    // The best thing to hold that still has ammunition.
    const usable = a => [a.primary, a.pistol].find(id => id && (a.inv[id].mag || a.inv[id].reserve)) || 'knife';

    function decide(a) {
      const b = a.bot, w = WEAPONS[a.weapon];
      perceive(a);
      if (match.t < b.breakUntil && b.path.length) return;
      if (b.visible) { b.state = 'engage'; return; }
      // Someone just slipped out of sight: hold the angle, maybe flush them out.
      if (b.memory && match.t - b.memory.t < 1.4 && b.memory.q.alive && !(a.c4 && b.use) && a.defuse === 0) {
        b.state = 'preaim';
        const d = dist(a, b.memory);
        if (b.tier.utility > 0 && d > 8 && d < 28 && match.t - b.memory.t > .3 && rng() < .35) {
          const kind = a.nades.he ? 'he' : 'flash';
          toss(a, kind, b.memory.x, b.memory.z, 4);
        }
        return;
      }
      if (b.task) return;
      objective(a);
      // A throw was just queued: leave the grenade in hand.
      if (b.task) return;
      const quiet = !b.memory || match.t - b.memory.t > 1.5;
      if (quiet && w.kind === 'gun' && !a.reload && a.inv[a.weapon].mag < w.mag * .45 && a.inv[a.weapon].reserve > 0) match.reload(a);
      const gun = usable(a);
      if (w.kind !== 'nade' && a.weapon !== gun && !a.reload) match.equip(a, gun);
    }
    function think(t) {
      for (const a of actors) {
        const b = a.bot;
        if (a.human || !a.alive || t < b.nextThink) continue;
        b.nextThink = t + .125;
        if (match.phase === 'live' || match.phase === 'planted') decide(a);
        else if (match.phase === 'end') perceive(a);
      }
    }

    // ------------------------------------------------ fingers and mouse, every tick
    function turn(a, yaw, pitch, stiff, dt) {
      const b = a.bot;
      b.vyaw += (stiff * stiff * wrap(yaw - a.yaw) - 1.5 * stiff * b.vyaw) * dt;
      b.vpitch += (stiff * stiff * (pitch - a.pitch) - 1.5 * stiff * b.vpitch) * dt;
      a.yaw += b.vyaw * dt;
      a.pitch = clamp(a.pitch + b.vpitch * dt, -1.4, 1.4);
    }
    // Keys that move along a world direction for the current view. Eight directions only, so near a corner
    // the closest one can point into the wall: take the closest one that is actually free.
    const KEYS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];          // [forward, right]
    function steer(a, wx, wz) {
      const s = Math.sin(a.yaw), c = Math.cos(a.yaw), length = Math.hypot(wx, wz) || 1, i = a.input;
      let pick = null, score = -Infinity;
      for (const [f, r] of KEYS) {
        const l = Math.hypot(f, r), dx = (-s * f + c * r) / l, dz = (-c * f - s * r) / l;
        let value = (dx * wx + dz * wz) / length;
        if (value <= score || value < -.2) continue;
        const floor = Map3.floorY(a.x + dx * .2, a.z + dz * .2);
        if (floor === null || Map3.blocked(a.x + dx * .2, a.z + dz * .2, a.y, M.radius, M.height, M.stepUp)) value -= 1.2;
        if (value > score) { score = value; pick = [f, r]; }
      }
      i.f = pick?.[0] > 0; i.b = pick?.[0] < 0; i.r = pick?.[1] > 0; i.l = pick?.[1] < 0;
    }
    function engage(a, dt) {
      const b = a.bot, q = b.target, w = WEAPONS[a.weapon], t = match.t, i = a.input, tier = b.tier;
      const d = dist(a, q), eye = Sim.eyeAt(a);
      const stress = a.hp < 40 || d > 30 || a.weapon === 'awp';
      const ty = stress ? q.y + 1.3 - q.crouch * .35 : Sim.headCentre(q) - .02;
      if (t >= b.errAt) {
        b.errAt = t + .22;
        const size = tier.error * RAD * (.4 + rng()) * Math.max(.4, 1 - (t - b.seenSince) * .45) * (1 + Math.hypot(q.vx, q.vz) / 9);
        const angle = rng() * Math.PI * 2;
        b.errYaw = Math.cos(angle) * size; b.errPitch = Math.sin(angle) * size * .7;
      }
      const yaw = yawTo(a.x, a.z, q.x, q.z), pitch = Math.atan2(ty - eye[1], d);
      // Pull against the recoil, as far as this tier knows the pattern.
      const [rx, ry] = w.kind === 'gun' ? Sim.recoilAt(a.weapon, Sim.sprayIndex(a, t)) : [0, 0];
      turn(a, yaw + b.errYaw + rx * tier.spray * RAD, pitch + b.errPitch - ry * tier.spray * RAD, tier.turn, dt);
      const off = Math.hypot(wrap(a.yaw - rx * RAD * tier.spray - yaw), a.pitch + ry * RAD * tier.spray - pitch);
      i.f = i.b = i.l = i.r = i.jump = i.use = i.walk = i.crouch = false;

      if (w.kind === 'knife') {
        steer(a, q.x - a.x, q.z - a.z);
        match.trigger(a, d < 1.5 && !a.held);
        return;
      }
      if (w.kind !== 'gun') { match.equip(a, usable(a)); return; }
      if (!a.inv[a.weapon].mag && !a.inv[a.weapon].reserve) { match.equip(a, usable(a)); return; }
      const speed = Math.hypot(a.vx, a.vz), accurate = speed <= M.accurate * Sim.maxSpeed(a);
      const react = t >= b.reactAt;
      if (b.burst <= 0 && t >= b.restUntil) {
        b.burst = d > 25 ? 2 + Math.floor(rng() * 2) : d > 12 ? 4 + Math.floor(rng() * 3) : 14;
        b.resting = false;
      }
      if (b.burst <= 0 && !b.resting) {
        // Burst done: step aside, then settle again.
        b.resting = true;
        b.restUntil = t + (tier.counter > .5 ? .18 + rng() * .22 : .35 + rng() * .3);
        b.strafe = -b.strafe;
      }
      const shooting = react && t >= b.restUntil && b.burst > 0;
      if (!shooting) {
        // Strafe between bursts (and while still reacting).
        const sx = Math.cos(a.yaw) * b.strafe, sz = -Math.sin(a.yaw) * b.strafe;
        if (react && Map3.blocked(a.x + sx * .6, a.z + sz * .6, a.y, .36, 1.8, .34)) b.strafe = -b.strafe;
        if (react || tier.counter < .5) steer(a, sx, sz);
      } else if (!accurate && speed > .2) {
        // Counter-strafe: press against the motion. Rookies often just let go.
        if (b.brake === undefined || t > b.brake.until) b.brake = { hard: rng() < tier.counter, until: t + .5 };
        if (b.brake.hard) steer(a, -a.vx, -a.vz);
      }
      // Nose to nose neither can line up a shot: give ground.
      if (d < 1.2) { i.f = i.b = i.l = i.r = false; steer(a, a.x - q.x || Math.sin(a.yaw), a.z - q.z || Math.cos(a.yaw)); }
      if (a.weapon === 'awp') {
        const scoped = a.scope > 0 && t - a.scopeAt > .2;
        if (!a.scope && t >= a.drawUntil && t >= a.boltUntil && d > 6) { match.alt(a, true); match.alt(a, false); }
        if (d > 6 && !scoped) { if (a.held) match.trigger(a, false); return; }
      }
      const window = Math.max(Math.atan(.28 / Math.max(1, d)), tier.error * RAD * 1.1);
      const loose = tier.counter < .5 && rng() < .02;
      // Fire only at someone in plain sight right now: never at a memory, never through smoke.
      const may = shooting && (accurate || d < 7 || loose) && off < window && q.alive && match.sees(a, q);
      if (!may) { if (a.held) match.trigger(a, false); return; }
      if (w.auto) match.trigger(a, true);
      else if (a.held) match.trigger(a, false);
      else if (t >= a.inv[a.weapon].nextShot + (1 - tier.counter) * .15 + .02) match.trigger(a, true);
      if (a.inv[a.weapon].mag === 0 && d < 18 && a.weapon === a.primary && a.pistol && a.inv[a.pistol].mag) match.equip(a, a.pistol);
    }

    function travel(a, dt) {
      const b = a.bot, i = a.input, t = match.t;
      i.f = i.b = i.l = i.r = i.jump = i.walk = i.crouch = false;
      i.use = b.use;
      let next = b.path[0];
      while (next) {
        const last = b.path.length === 1;
        if (Math.hypot(next.x - a.x, next.z - a.z) < (last ? .45 : .7)) { b.path.shift(); next = b.path[0]; continue; }
        // Cut the corner once the following point is in a straight line.
        if (!last && Math.hypot(next.x - a.x, next.z - a.z) < 3 && walkable(a.x, a.z, b.path[1].x, b.path[1].z)) { b.path.shift(); next = b.path[0]; continue; }
        break;
      }
      let wx = 0, wz = 0;
      if (next && !a.plant && !a.defuse && !b.task) { wx = next.x - a.x; wz = next.z - a.z; const l = Math.hypot(wx, wz) || 1; wx /= l; wz /= l; }

      // Where to look: the last contact, a fresh noise, the tagged angle, or the road ahead.
      let look = null;
      if (t < b.breakUntil && next) look = [next.x, next.z];
      else if (b.state === 'preaim' && b.memory) look = [b.memory.x, b.memory.z];
      else if (b.heard && t - b.heard.t < 2 && dist(a, b.heard) < 30 && match.sees(a, { x: b.heard.x, y: b.heard.y, z: b.heard.z, crouch: 0 })) look = [b.heard.x, b.heard.z];
      else if (b.look && (!next || b.path.length <= 1 || Math.hypot(b.look[0] - a.x, b.look[1] - a.z) < 14)) look = b.look;
      else if (next) look = b.path.length > 1 && Math.hypot(next.x - a.x, next.z - a.z) < 2 ? [b.path[1].x, b.path[1].z] : [next.x, next.z];
      const yaw = look ? yawTo(a.x, a.z, look[0], look[1]) : a.yaw;
      const sweep = !next && b.stay ? Math.sin(t * .7 + a.id) * .22 : 0;
      turn(a, yaw + sweep, 0, b.tier.turn * .7, dt);

      if (b.state === 'preaim') { wx = wz = 0; }
      if (wx || wz) {
        steer(a, wx, wz);
        // Stuck on a corner: sidestep, hop, and plan again.
        if (t - b.probe.t > .8) {
          if (Math.hypot(a.x - b.probe.x, a.z - b.probe.z) < .35 && match.phase !== 'freeze') {
            b.unstickUntil = t + .35; b.strafe = rng() < .5 ? -1 : 1;
            const goal = b.goal;
            if (goal) {
              const n = nearestNode(a.x, a.z);
              b.path = [n, ...route(n, nearestNode(goal.x, goal.z), danger[a.team]).slice(1), goal];
            }
          }
          b.probe = { x: a.x, z: a.z, t };
        }
        if (t < b.unstickUntil) { steer(a, -wz * b.strafe, wx * b.strafe); i.jump = true; }
      } else b.probe = { x: a.x, z: a.z, t };
      if (a.held) match.trigger(a, false);
    }

    function throwing(a, dt) {
      const b = a.bot, task = b.task, i = a.input;
      i.f = i.b = i.l = i.r = i.jump = i.use = false;
      if (match.t > task.until || (a.weapon !== task.kind && task.phase !== 'done')) { b.task = null; match.trigger(a, false); match.alt(a, false); if (a.weapon === task.kind) match.equip(a, match.best(a)); return; }
      turn(a, task.yaw, task.pitch, 16, dt);
      const aimed = Math.abs(wrap(a.yaw - task.yaw)) < .05 && Math.abs(a.pitch - task.pitch) < .05 && Math.hypot(a.vx, a.vz) < .6;
      if (task.phase === 'draw' && aimed && match.t >= a.drawUntil) {
        a.yaw = task.yaw; a.pitch = task.pitch;
        if (task.power !== 'lob') match.trigger(a, true);
        if (task.power !== 'full') match.alt(a, true);
        task.phase = 'cook';
        task.release = match.t + NADE.prime + .05;
      } else if (task.phase === 'cook' && match.t >= task.release) {
        a.yaw = task.yaw; a.pitch = task.pitch;
        match.trigger(a, false); match.alt(a, false);
        task.phase = 'done';
        task.until = match.t + .15;
      }
    }

    function act(a, dt) {
      const b = a.bot;
      if (match.phase === 'freeze' || match.phase === 'over') { a.input.f = a.input.b = a.input.l = a.input.r = a.input.use = false; return; }
      if (a.blindUntil > match.t) {
        // Blind: back off and wait for sight to return.
        b.visible = false;
        if (a.held) match.trigger(a, false);
        a.input.f = a.input.use = false; a.input.b = a.blindUntil - match.t > .5;
        a.input.l = b.strafe < 0; a.input.r = b.strafe > 0;
        return;
      }
      let fight = b.visible && b.target.alive && !(b.state === 'defuse' && a.defuse > (a.kit ? 3.5 : 7.5));
      // Too far for this gun, unless we are the ones being hit.
      if (fight && dist(a, b.target) > reach(a.weapon) && match.t - a.lastHurtAt > 1) fight = false;
      // Watchdog: any reason for not getting anywhere (a stand-off, two goals pulling apart) ends the same way.
      const here = b.anchor, holding = !b.visible && !b.path.length && (b.state === 'hold' || b.state === 'save');
      // A one-tick flicker into 'hold' between sightings does not count as holding an angle.
      if (!holding) b.holdSince = match.t;
      if (!here || match.t - b.holdSince > .5 || a.plant || a.defuse || Math.hypot(a.x - here.x, a.z - here.z) > .65) b.anchor = { x: a.x, z: a.z, since: match.t };
      else if (match.t - here.since > 3.2) {
        const next = NODES.filter(n => { const d = Math.hypot(n.x - a.x, n.z - a.z); return d > 2 && d < 10 && walkable(a.x, a.z, n.x, n.z); });
        const n = next.length ? next[Math.floor(rng() * next.length)] : nearestNode(a.x, a.z);
        b.path = [n]; b.goal = { x: n.x, z: n.z }; b.task = null; b.look = null;
        b.breakUntil = match.t + 1.6;
        here.since = match.t - 1.6;
      }
      const breaking = match.t < b.breakUntil && b.path.length && !(fight && dist(a, b.target) < 4);
      if (breaking) { fight = false; b.state = 'rotate'; }
      if (fight) { b.task = null; engage(a, dt); }
      else if (b.task) throwing(a, dt);
      else travel(a, dt);
    }

    // Checked after the movement step, right before a held trigger fires: only at someone in plain sight.
    const mayFire = a => !!a.bot.target && a.bot.target.alive && a.blindUntil <= match.t && match.sees(a, a.bot.target);
    const brain = { think, act, hear, mayFire, roundStart, roundEnd, team };
    match.brain = brain;
    return brain;
  }

  globalThis.ArenaBots = Object.freeze({ TIERS, NODES, PLANS, create, graph, route, walkable, nearestNode });
})();
