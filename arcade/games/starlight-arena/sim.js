/* 「砂城」 simulation: 64 Hz movement, continuous-time weapons, hitscan. Times are seconds. No DOM. */
(() => {
  'use strict';
  const { RAD, MOVE: M, WEAPONS, NADE, ZONES, SCOPE, SPRAY } = globalThis.ArenaTune;
  const Map3 = globalThis.ArenaMap;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const mulberry = seed => () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const ammo = w => ({ mag: w.mag, reserve: w.reserve, nextShot: 0 });
  function createPlayer(x = 0, z = 0, yaw = 0, weapon = 'ak') {
    const y = Map3.floorY(x, z) ?? 0;
    const inv = {};
    for (const id of Object.keys(WEAPONS)) inv[id] = ammo(WEAPONS[id]);
    return { x, y, z, px: x, py: y, pz: z, vx: 0, vy: 0, vz: 0, yaw, pitch: 0, crouch: 0, onGround: true, air: 0,
      jumpHeld: false, jumpBuffer: 0, landAt: -9, stride: 0, hp: 100, armor: 100, helmet: true, alive: true,
      inv, weapon, last: 'knife', primary: WEAPONS[weapon].slot === 1 ? weapon : 'ak', pistol: 'usp', drawUntil: 0,
      reload: null, spray: 0, lastShot: -9, lastIndex: 0, bloom: 0, scope: 0, scopeAt: -9, restore: 0, boltUntil: 0,
      viewKickAt: -9, buffered: -9 };
  }
  // targetsFor(shooter), when set, decides who a shot can hit (teams, spawn shields).
  const createWorld = (seed = 1) => ({ rng: mulberry(seed), targets: [], events: [], targetsFor: null, nades: [], smokes: [] });
  const targetsOf = (world, p) => world.targetsFor ? world.targetsFor(p) : world.targets;

  // ------------------------------------------------------------ movement
  const eyeHeight = p => lerp(M.eye, M.crouchEye, p.crouch);
  const hullHeight = p => lerp(M.height, M.crouchHeight, p.crouch);
  function maxSpeed(p) {
    const w = WEAPONS[p.weapon];
    return p.scope && w.scopedSpeed ? w.scopedSpeed : w.speed;
  }
  // One fixed tick. input: { f, b, l, r, walk, crouch, jump }; world time `t`.
  function step(world, p, input, t, dt = M.TICK) {
    p.px = p.x; p.py = p.y; p.pz = p.z;
    const wantCrouch = input.crouch ? 1 : 0;
    if (wantCrouch !== p.crouch) {
      const next = clamp(p.crouch + Math.sign(wantCrouch - p.crouch) * dt / M.crouchBlend, 0, 1);
      // Standing up needs headroom; in the air it also lowers the feet, which needs room below.
      const height = lerp(M.height, M.crouchHeight, next);
      const room = p.onGround ? !headBlocked(p, height)
        : !Map3.blocked(p.x, p.z, p.y + (M.height - M.crouchHeight) * next, M.radius, height, .02);
      if (next > p.crouch || room) p.crouch = next;       // otherwise stay tucked until there is space
    }
    if (input.jump && !p.jumpHeld) p.jumpBuffer = M.jumpBuffer;
    p.jumpHeld = !!input.jump;

    const speed = Math.hypot(p.vx, p.vz);
    if (p.onGround && speed > 0) {
      const k = Math.max(0, speed - Math.max(speed, M.stopSpeed) * M.friction * dt) / speed;
      p.vx *= k; p.vz *= k;
    }
    const fwd = (input.f ? 1 : 0) - (input.b ? 1 : 0), side = (input.r ? 1 : 0) - (input.l ? 1 : 0);
    if (fwd || side) {
      const len = Math.hypot(fwd, side), s = Math.sin(p.yaw), c = Math.cos(p.yaw);
      const wx = (-s * fwd + c * side) / len, wz = (-c * fwd - s * side) / len;
      // Being hit tags the legs: the factor recovers over half a second.
      const tag = p.tagged && t - p.tagAt < .5 ? lerp(p.tagged, 1, (t - p.tagAt) / .5) : 1;
      const max = maxSpeed(p) * (p.crouch > .5 ? M.crouch : input.walk ? M.walk : 1) * tag;
      const add = (p.onGround ? max : M.airCap) - (p.vx * wx + p.vz * wz);
      if (add > 0) {
        const a = Math.min(add, (p.onGround ? M.accel : M.airAccel) * dt * max);
        p.vx += wx * a; p.vz += wz * a;
      }
    }
    if (p.jumpBuffer > 0 && (p.onGround || p.air < M.coyote) && p.vy <= 0) {
      p.vy = M.jump; p.onGround = false; p.air = M.coyote; p.jumpBuffer = 0;
      world.events.push({ type: 'jump' });
    }
    p.jumpBuffer -= dt;

    // In the air a crouch tucks the feet up (crouch-jump onto 1.25 m cover).
    const tuck = p.onGround ? 0 : (M.height - M.crouchHeight) * p.crouch;
    const feet = p.y + tuck, climb = p.onGround ? M.stepUp : .02, tall = hullHeight(p);
    const nx = p.x + p.vx * dt;
    if (Map3.blocked(nx, p.z, feet, M.radius, tall, climb)) p.vx = 0; else p.x = nx;
    const nz = p.z + p.vz * dt;
    if (Map3.blocked(p.x, nz, feet, M.radius, tall, climb)) p.vz = 0; else p.z = nz;

    if (p.onGround) {
      const g = Map3.standY(p.x, p.z, M.radius, p.y + M.stepUp);
      if (g >= p.y - M.stepUp) { p.y = g; p.vy = 0; p.air = 0; } else p.onGround = false;
    }
    if (!p.onGround) {
      p.air += dt;
      p.vy -= M.gravity * dt;
      p.y += p.vy * dt;
      const tucked = (M.height - M.crouchHeight) * p.crouch;
      const g = Map3.standY(p.x, p.z, M.radius, p.y + tucked - p.vy * dt + .02);
      if (p.vy <= 0 && p.y + tucked <= g) {
        p.y = g; p.vy = 0; p.onGround = true; p.air = 0; p.landAt = t;
        world.events.push({ type: 'land' });
      }
      const roof = Map3.roofAt(p.x, p.z);
      if (roof !== null && p.y + tall > roof && p.vy > 0) { p.y = roof - tall; p.vy = 0; }
    }
    if (p.onGround) {
      p.stride += Math.hypot(p.x - p.px, p.z - p.pz);
      if (p.stride > 2.1) {
        p.stride = 0;
        if (Math.hypot(p.vx, p.vz) > M.walk * maxSpeed(p) + .1) world.events.push({ type: 'step' });
      }
    }
    // Last resort: a grounded hull that stays inside something is let go.
    if (p.onGround && Map3.blocked(p.x, p.z, p.y, M.radius, hullHeight(p), M.stepUp)) {
      p.stuck = (p.stuck || 0) + 1;
      if (p.stuck >= 8 && unstick(p)) p.stuck = 0;
    } else p.stuck = 0;
  }
  // Move to the nearest free spot on the same floor: rings of 5 cm out to 60 cm, in a fixed order.
  function unstick(p) {
    const tall = hullHeight(p);
    for (let ring = 1; ring <= 12; ring++) for (let k = 0; k < 32; k++) {
      const a = k * Math.PI / 16, x = p.x + Math.cos(a) * ring * .05, z = p.z + Math.sin(a) * ring * .05;
      const y = Map3.standY(x, z, M.radius, p.y + M.stepUp), roof = Map3.roofAt(x, z);
      if (Math.abs(y - p.y) > M.stepUp || (roof !== null && y + tall > roof) ||
        Map3.blocked(x, z, y, M.radius, tall, M.stepUp)) continue;
      p.x = x; p.y = y; p.z = z;
      return true;
    }
    return false;
  }
  function headBlocked(p, height) {
    const roof = Map3.roofAt(p.x, p.z);
    return roof !== null && p.y + height > roof;
  }

  // ------------------------------------------------------------ accuracy and recoil
  function cone(p, t) {
    const w = WEAPONS[p.weapon];
    if (w.kind !== 'gun') return 0;
    let base = p.crouch > .5 ? w.crouchCone : w.cone;
    if (w.scopedCone !== undefined) base = p.scope ? lerp(w.cone, w.scopedCone, clamp((t - p.scopeAt) / SCOPE.settle, 0, 1)) : w.cone;
    const bloom = p.bloom * Math.exp(-Math.max(0, t - p.lastShot) / w.tau);
    const ratio = Math.hypot(p.vx, p.vz) / maxSpeed(p);
    const move = w.moveMax * Math.sqrt(clamp((ratio - M.accurate) / .61, 0, 1));
    const total = base + bloom + move + (p.onGround ? 0 : w.air);
    return t - p.landAt < M.landTime ? total * (1 + M.landPenalty) : total;
  }
  // Recoil offset [right, up] in degrees of the shot with this spray index.
  function recoilAt(weapon, index) {
    const list = WEAPONS[weapon].pattern || [];
    let x = 0, y = 0;
    for (let i = 0; i <= Math.min(Math.floor(index), list.length - 1); i++) { x += list[i][0]; y += list[i][1]; }
    return [x, y];
  }
  function sprayIndex(p, t) {
    const w = WEAPONS[p.weapon], idle = t - p.lastShot - SPRAY.recoverAfter * (w.interval || 0);
    return idle <= 0 ? p.spray : Math.max(0, p.spray - idle / SPRAY.perShot);
  }
  // What the camera adds to the aim [right, up] (degrees).
  function viewOffset(p, t) {
    const w = WEAPONS[p.weapon];
    if (w.kind !== 'gun') return [0, 0];
    const fade = Math.exp(-Math.max(0, t - p.lastShot - SPRAY.recoverAfter * w.interval) / SPRAY.viewTau);
    const [x, y] = recoilAt(p.weapon, p.lastIndex);
    const age = t - p.viewKickAt;
    const kick = age >= 0 && age < 1 ? (w.viewKick || SPRAY.shotPunch) * Math.exp(-age / SPRAY.viewTau) * Math.min(1, age / .016 + .5) : 0;
    return [x * SPRAY.viewShare * fade, y * SPRAY.viewShare * fade + kick];
  }

  // ------------------------------------------------------------ damage and hits
  function damage(weapon, zone, dist, target = { armor: 100, helmet: true }) {
    const w = WEAPONS[weapon];
    const raw = w.damage * Math.pow(w.range, dist / 9.525) * ZONES[zone];
    const armored = zone === 'head' ? target.helmet : zone !== 'leg' && target.armor > 0;
    return { hp: Math.round(armored ? raw * w.armorPass : raw), armor: armored ? Math.round(raw * (1 - w.armorPass) / 2) : 0 };
  }
  function slab(o, d, x0, x1, y0, y1, z0, z1) {
    let near = -Infinity, far = Infinity;
    for (let k = 0; k < 3; k++) {
      const lo = k === 0 ? x0 : k === 1 ? y0 : z0, hi = k === 0 ? x1 : k === 1 ? y1 : z1, inv = 1 / (d[k] || 1e-12);
      const a = (lo - o[k]) * inv, b = (hi - o[k]) * inv;
      near = Math.max(near, Math.min(a, b)); far = Math.min(far, Math.max(a, b));
    }
    return near <= far && near >= 0 ? near : Infinity;
  }
  const headCentre = q => q.y + 1.66 - (M.height - M.crouchHeight) * (q.crouch || 0);
  // Nearest body part of one target along a ray: { t, zone } or null.
  function hitBody(o, d, q) {
    const drop = (M.height - M.crouchHeight) * (q.crouch || 0);
    let best = Infinity, zone = null;
    const hx = o[0] - q.x, hy = o[1] - headCentre(q), hz = o[2] - q.z;
    const b = hx * d[0] + hy * d[1] + hz * d[2], disc = b * b - (hx * hx + hy * hy + hz * hz - .16 * .16);
    if (disc >= 0 && -b - Math.sqrt(disc) >= 0) { best = -b - Math.sqrt(disc); zone = 'head'; }
    if (!q.headOnly) {
      for (const [name, half, depth, y0, y1] of [['chest', .23, .18, 1.17, 1.50], ['stomach', .21, .17, .92, 1.17],
        ['leg', .20, .16, 0, .92], ['arm', .34, .10, .95, 1.47]]) {
        const lo = name === 'leg' ? 0 : y0 - drop, hi = y1 - drop;
        const at = slab(o, d, q.x - half, q.x + half, q.y + lo, q.y + hi, q.z - depth, q.z + depth);
        if (at < best) { best = at; zone = name; }
      }
    }
    return zone ? { t: best, zone } : null;
  }

  // ------------------------------------------------------------ actions
  function direction(yaw, pitch) {
    const c = Math.cos(pitch);
    return [-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c];
  }
  // The eye between the last two ticks (alpha 0..1): what the player sees when clicking.
  const eyeAt = (p, alpha = 1) => [lerp(p.px, p.x, alpha), lerp(p.py, p.y, alpha) + eyeHeight(p), lerp(p.pz, p.z, alpha)];

  function switchTo(world, p, id, t) {
    const w = WEAPONS[id];
    if (!w || id === p.weapon) return false;
    p.last = p.weapon; p.weapon = id;
    if (w.slot === 1) p.primary = id;
    if (w.slot === 2) p.pistol = id;
    Object.assign(p, { drawUntil: t + w.draw, reload: null, spray: 0, lastIndex: 0, bloom: 0, scope: 0, restore: 0,
      boltUntil: 0, lastShot: -9, viewKickAt: -9, buffered: -9 });
    world.events.push({ type: 'draw', weapon: id });
    return true;
  }
  function startReload(world, p, t) {
    const w = WEAPONS[p.weapon], a = p.inv[p.weapon];
    if (w.kind !== 'gun' || p.reload || t < p.drawUntil || a.mag >= w.mag || a.reserve <= 0) return false;
    p.reload = { start: t, lands: t + w.lands, end: t + w.reload, done: false };
    p.scope = 0; p.restore = 0;
    world.events.push({ type: 'reload', weapon: p.weapon });
    return true;
  }
  // Right button: cycle the AWP scope, or a heavy stab with the knife.
  function secondary(world, p, t, alpha = 1) {
    if (p.weapon === 'knife') return stab(world, p, t, true, alpha);
    if (p.weapon !== 'awp' || t < p.drawUntil || t < p.boltUntil || p.reload) return false;
    if (!p.scope) p.scopeAt = t;
    p.scope = (p.scope + 1) % 3;
    world.events.push({ type: 'scope', level: p.scope });
    return true;
  }
  function stab(world, p, t, heavy, alpha) {
    const w = WEAPONS.knife, a = p.inv.knife;
    if (t < p.drawUntil || t < a.nextShot) return false;
    a.nextShot = t + (heavy ? w.heavyInterval : w.interval);
    const o = eyeAt(p, alpha), f = direction(p.yaw, 0);
    let hit = null;
    for (const q of targetsOf(world, p)) {
      if (!q.alive) continue;
      const dx = q.x - o[0], dz = q.z - o[2], dist = Math.hypot(dx, dz);
      if (dist > w.reach || Math.abs(q.y - p.y) > 1.2 || (dx * f[0] + dz * f[2]) / (dist || 1) < .6) continue;
      const facing = direction(q.yaw || 0, 0), back = facing[0] * f[0] + facing[2] * f[2] > .5;
      const hp = (heavy ? w.heavy : w.slash) * (back ? w.back : 1);
      hit = { target: q, zone: back ? 'back' : 'chest', hp };
      wound(world, q, hp, 'chest', 'knife');
      break;
    }
    world.events.push({ type: 'stab', heavy, hit });
    return true;
  }
  function wound(world, q, hp, zone, weapon) {
    q.hp -= hp;
    if (q.hp <= 0 && q.alive) { q.alive = false; world.events.push({ type: 'kill', target: q, zone, weapon }); }
  }
  // One pull of the trigger at time t. Returns the shot, or null if nothing could fire.
  function fire(world, p, t, alpha = 1) {
    const w = WEAPONS[p.weapon], a = p.inv[p.weapon];
    if (!p.alive || w.kind === 'nade') return null;
    if (w.kind === 'knife') { stab(world, p, t, false, alpha); return null; }
    if (t < p.drawUntil || t < a.nextShot - 1e-9) return null;
    if (p.reload) { if (a.mag <= 0) return null; p.reload = null; }
    if (a.mag <= 0) {
      a.nextShot = t + .25;
      world.events.push({ type: 'dry' });
      startReload(world, p, t);
      return null;
    }
    const spread = cone(p, t), index = Math.floor(sprayIndex(p, t) + 1e-6), [rx, ry] = recoilAt(p.weapon, index);
    const bloom = p.bloom * Math.exp(-Math.max(0, t - p.lastShot) / w.tau);
    const yaw = p.yaw - rx * RAD, pitch = p.pitch + ry * RAD, f = direction(yaw, pitch);
    const right = [Math.cos(yaw), 0, -Math.sin(yaw)];
    const up = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
    const r = Math.tan(spread * RAD * Math.sqrt(world.rng())), turn = world.rng() * Math.PI * 2;
    const d = [0, 1, 2].map(i => f[i] + (right[i] * Math.cos(turn) - up[i] * Math.sin(turn)) * r);
    const len = Math.hypot(...d);
    for (let i = 0; i < 3; i++) d[i] /= len;

    a.mag--; a.nextShot = t + w.interval;
    const o = eyeAt(p, alpha);
    let wall = Map3.raycast(o[0], o[1], o[2], d[0], d[1], d[2]), through = 1;
    const thin = wall && wall.box.kind === 'crate' && wall.exit - wall.t <= .6 ? wall : null;
    const nearest = limit => {
      let found = null;
      for (const q of targetsOf(world, p)) {
        if (!q.alive) continue;
        const h = hitBody(o, d, q);
        if (h && h.t < limit) { limit = h.t; found = { ...h, target: q }; }
      }
      return found;
    };
    let hit = nearest(wall ? wall.t : 140);
    if (!hit && thin) {
      wall = Map3.raycast(o[0], o[1], o[2], d[0], d[1], d[2], 140, thin.box);
      hit = nearest(wall ? wall.t : 140);
      through = .55;
    }
    const reach = hit ? hit.t : wall ? wall.t : 140;
    if (hit) {
      const dmg = damage(p.weapon, hit.zone, hit.t, hit.target);
      hit.hp = Math.round(dmg.hp * through); hit.helmet = hit.zone === 'head' && hit.target.helmet;
      hit.target.armor = Math.max(0, hit.target.armor - dmg.armor);
    }
    const shot = { type: 'shot', t, weapon: p.weapon, index, spread, origin: o, dir: d, hit,
      end: [o[0] + d[0] * reach, o[1] + d[1] * reach, o[2] + d[2] * reach],
      wall: !hit && wall ? { normal: [wall.nx, wall.ny, wall.nz], box: wall.box } : null, thin: !!thin,
      blind: (p.blindUntil || 0) > t, smoked: false,
      speed: Math.hypot(p.vx, p.vz), maxSpeed: maxSpeed(p) };
    if (world.smokes.length) shot.smoked = smokeDepth(world, o, shot.end, t) > NADE.block;
    world.events.push(shot);
    if (hit) wound(world, hit.target, hit.hp, hit.zone, p.weapon);

    p.bloom = bloom + w.bloom; p.spray = index + 1; p.lastIndex = index; p.lastShot = t; p.viewKickAt = t;
    if (p.weapon === 'awp') {
      p.restore = a.mag > 0 ? p.scope : 0; p.scope = 0; p.boltUntil = t + w.interval;
      world.events.push({ type: 'bolt' });
    }
    return shot;
  }
  // Called every rendered frame: trigger held, buffered clicks, reloads and the bolt.
  function update(world, p, t, held, alpha = 1) {
    const w = WEAPONS[p.weapon], a = p.inv[p.weapon];
    if (p.reload) {
      if (!p.reload.done && t >= p.reload.lands) {
        const n = Math.min(w.mag - a.mag, a.reserve);
        a.mag += n; a.reserve -= n; p.reload.done = true; p.spray = 0;
      }
      if (t >= p.reload.end) p.reload = null;
    }
    if (p.restore && t >= p.boltUntil) { p.scope = p.restore; p.restore = 0; p.scopeAt = t; }
    if (w.auto && held && !p.reload) {
      // Sub-tick cadence: shots land on their own times even between frames (never a burst after a hitch).
      for (let n = 0; n < 3 && a.mag > 0 && t >= Math.max(a.nextShot, p.drawUntil); n++) {
        const due = Math.max(a.nextShot, p.drawUntil);
        if (!fire(world, p, t - due > .05 ? t : due, alpha)) break;
      }
    } else if (!w.auto && p.buffered > t - .1 && t >= Math.max(a.nextShot, p.drawUntil)) {
      p.buffered = -9;
      fire(world, p, t, alpha);
    }
    if (w.kind === 'gun' && a.mag === 0 && a.reserve > 0 && !p.reload && t - p.lastShot > .3) startReload(world, p, t);
  }
  // The trigger's press edge.
  function press(world, p, t, alpha = 1) {
    const a = p.inv[p.weapon];
    if (p.weapon !== 'knife' && !WEAPONS[p.weapon].auto && (t < a.nextShot || t < p.drawUntil)) { p.buffered = t; return null; }
    return fire(world, p, t, alpha);
  }
  // ------------------------------------------------------------ grenades
  const SPEEDS = { full: NADE.full, mid: NADE.mid, lob: NADE.lob };
  function launch(kind, p, power, t) {
    const o = eyeAt(p), lift = .1 * Math.max(0, 1 - Math.abs(p.pitch) / 1.4), d = direction(p.yaw, p.pitch + lift), v = SPEEDS[power];
    const reach = Map3.raycast(o[0], o[1], o[2], d[0], d[1], d[2], .5), out = reach ? Math.max(0, reach.t - .1) : .4;
    return { kind, x: o[0] + d[0] * out, y: o[1] + d[1] * out - .08, z: o[2] + d[2] * out,
      vx: d[0] * v + p.vx * NADE.inherit, vy: d[1] * v + (p.vy || 0) * NADE.inherit, vz: d[2] * v + p.vz * NADE.inherit,
      born: t, by: p, bounced: 0 };
  }
  // One step of flight. Returns the impact speed if it bounced, else 0.
  function fly(n, dt) {
    n.vy -= NADE.gravity * dt;
    const speed = Math.hypot(n.vx, n.vy, n.vz);
    if (speed < 1e-4) return 0;
    const dx = n.vx / speed, dy = n.vy / speed, dz = n.vz / speed, reach = speed * dt;
    const hit = Map3.raycast(n.x, n.y, n.z, dx, dy, dz, reach + .07);
    if (!hit) { n.x += n.vx * dt; n.y += n.vy * dt; n.z += n.vz * dt; return 0; }
    const free = Math.max(0, hit.t - .07);
    n.x += dx * free; n.y += dy * free; n.z += dz * free;
    const along = n.vx * hit.nx + n.vy * hit.ny + n.vz * hit.nz;
    // Normal speed loses most of its energy; the rest slides on.
    n.vx = (n.vx - hit.nx * along) * NADE.grip - hit.nx * along * NADE.bounce;
    n.vy = (n.vy - hit.ny * along) * NADE.grip - hit.ny * along * NADE.bounce;
    n.vz = (n.vz - hit.nz * along) * NADE.grip - hit.nz * along * NADE.bounce;
    if (hit.ny > 0 && n.vy < .9) n.vy = 0;
    n.bounced++;
    return Math.abs(along);
  }
  const due = (n, t) => n.kind === 'smoke'
    ? t - n.born >= NADE.smokeMax || (t - n.born > .5 && Math.hypot(n.vx, n.vy, n.vz) < NADE.smokeRest)
    : t - n.born >= NADE.fuse - 1e-9;
  function throwNade(world, p, kind, power, t) {
    world.nades.push(launch(kind, p, power, t));
    world.events.push({ type: 'throw', kind, power });
  }
  function stepNades(world, t, dt = M.TICK) {
    for (let i = world.smokes.length - 1; i >= 0; i--) if (t > world.smokes[i].end) world.smokes.splice(i, 1);
    for (let i = world.nades.length - 1; i >= 0; i--) {
      const n = world.nades[i], impact = fly(n, dt);
      if (impact > 1.6) world.events.push({ type: 'bounce', x: n.x, y: n.y, z: n.z, by: n.by });
      if (!due(n, t)) continue;
      world.nades.splice(i, 1);
      if (n.kind === 'smoke') world.smokes.push(makeSmoke(world, n.x, n.y, n.z, t));
      if (n.kind === 'he') {
        for (const s of world.smokes) {
          s.holes.push({ x: n.x, y: n.y + .6, z: n.z, r: NADE.hole, until: t + NADE.holeTime });
        }
      }
      world.events.push({ type: 'boom', kind: n.kind, x: n.x, y: n.y, z: n.z, by: n.by });
    }
  }
  // Flash: clear line of sight, distance falloff and how squarely the victim looked at it. Seconds.
  function flashTime(q, x, y, z) {
    const e = eyeAt(q), dx = x - e[0], dy = y + .1 - e[1], dz = z - e[2], d = Math.hypot(dx, dy, dz);
    if (d >= NADE.flashRange || !Map3.visible(e, [x, y + .1, z])) return 0;
    const f = direction(q.yaw, q.pitch), angle = Math.acos(clamp((dx * f[0] + dy * f[1] + dz * f[2]) / (d || 1), -1, 1)) / RAD;
    const facing = angle <= 53 ? 1 : angle <= 90 ? .55 : .18;
    return NADE.flashMax * clamp(1 - d / NADE.flashRange, 0, 1) * facing;
  }
  // HE: a Gaussian falloff, cut off at 6.7 m.
  function heRaw(d) {
    return d > NADE.heCut ? 0 : NADE.heDamage * Math.exp(-d * d / (2 * NADE.heSigma * NADE.heSigma));
  }
  function heDamage(q, x, y, z) {
    const near = clamp(y, q.y + .2, q.y + 1.4), d = Math.hypot(q.x - x, near - y, q.z - z);
    if (d > NADE.heCut) return 0;
    const from = [x, y + .15, z];
    if (!Map3.visible(from, [q.x, q.y + 1.1, q.z]) && !Map3.visible(from, [q.x, headCentre(q), q.z])) return 0;
    return Math.round(heRaw(d) * (q.armor > 0 ? NADE.heArmor : 1));
  }

  // ------------------------------------------------------------ smoke: one data source for sight and pictures
  // Flood the floor from the burst so the cloud flows around walls and never through them.
  function makeSmoke(world, x, y, z, t) {
    const G = .5, seen = new Set(['0,0']), cells = [{ x, z, d: 0 }], base = Map3.floorY(x, z) ?? y;
    const solidAt = (px, pz) => Map3.solids.some(s => px > s.x0 && px < s.x1 && pz > s.z0 && pz < s.z1 && s.y1 > base + 2);
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      for (const [ax, az] of [[G, 0], [-G, 0], [0, G], [0, -G]]) {
        const nx = c.x + ax, nz = c.z + az, key = `${Math.round((nx - x) / G)},${Math.round((nz - z) / G)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const floor = Map3.floorY(nx, nz), d = c.d + G;
        if (d > NADE.fill || floor === null || Math.abs(floor - base) > 1.6 || solidAt(nx, nz)) continue;
        cells.push({ x: nx, z: nz, d });
      }
    }
    // Farthest-point sampling spreads the spheres evenly over the flooded floor.
    const picked = [cells[0]], gap = cells.map(c => Math.hypot(c.x - x, c.z - z));
    while (picked.length < NADE.spheres) {
      let best = 0;
      for (let i = 1; i < cells.length; i++) if (gap[i] > gap[best]) best = i;
      const c = gap[best] > .2 ? cells[best] : cells[Math.floor(world.rng() * cells.length)];
      picked.push(c);
      cells.forEach((o, i) => { gap[i] = Math.min(gap[i], Math.hypot(o.x - c.x, o.z - c.z)); });
    }
    const spheres = picked.map((c, i) => ({ x: c.x, z: c.z, y: (Map3.floorY(c.x, c.z) ?? base) + (i % 3 === 2 ? 1.9 : .9),
      r: NADE.rMin + world.rng() * (NADE.rMax - NADE.rMin) }));
    return { x, y: base, z, born: t, end: t + NADE.bloom + NADE.hold + NADE.fade, spheres, holes: [] };
  }
  // Radius factor over the cloud's life: bloom, hold, fade.
  function smokeScale(s, t) {
    const age = t - s.born;
    if (age < 0 || t >= s.end) return 0;
    if (age < NADE.bloom) return .35 + .65 * age / NADE.bloom;
    const left = s.end - t;
    return left < NADE.fade ? Math.sqrt(left / NADE.fade) : 1;
  }
  const CUTS = 512, cutAt = new Float64Array(CUTS), cutKind = new Int8Array(CUTS);
  let cuts = 0;
  function span(a, dx, dy, dz, len, x, y, z, r, kind) {
    const ox = a[0] - x, oy = a[1] - y, oz = a[2] - z, b = ox * dx + oy * dy + oz * dz;
    const disc = b * b - (ox * ox + oy * oy + oz * oz - r * r);
    if (disc <= 0 || cuts > CUTS - 2) return;
    const root = Math.sqrt(disc), near = Math.max(0, -b - root), far = Math.min(len, -b + root);
    if (far <= near) return;
    for (const [at, sign] of [[near, 1], [far, -1]]) {
      let i = cuts++;
      for (; i > 0 && cutAt[i - 1] > at; i--) { cutAt[i] = cutAt[i - 1]; cutKind[i] = cutKind[i - 1]; }
      cutAt[i] = at; cutKind[i] = sign * kind;
    }
  }
  // Metres of smoke along the segment a -> b: the union of all spheres, minus the holes HE blew.
  function smokeDepth(world, a, b, t) {
    if (!world.smokes.length) return 0;
    let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return 0;
    dx /= len; dy /= len; dz /= len;
    cuts = 0;
    for (const s of world.smokes) {
      const k = smokeScale(s, t);
      if (!k) continue;
      for (const q of s.spheres) span(a, dx, dy, dz, len, q.x, q.y, q.z, q.r * k, 1);
      for (const h of s.holes) if (t < h.until) span(a, dx, dy, dz, len, h.x, h.y, h.z, h.r, 2);
    }
    let depth = 0, smoke = 0, hole = 0;
    for (let i = 0; i < cuts; i++) {
      if (i && smoke > 0 && hole === 0) depth += cutAt[i] - cutAt[i - 1];
      const k = cutKind[i];
      if (k === 1) smoke++; else if (k === -1) smoke--; else if (k === 2) hole++; else hole--;
    }
    return depth;
  }
  // 0 outside .. 1 deep inside a cloud: the camera fog.
  function smokeAt(world, x, y, z, t) {
    let thick = 0;
    for (const s of world.smokes) {
      const k = smokeScale(s, t);
      if (!k || s.holes.some(h => t < h.until && Math.hypot(x - h.x, y - h.y, z - h.z) < h.r)) continue;
      for (const q of s.spheres) thick = Math.max(thick, (q.r * k - Math.hypot(x - q.x, y - q.y, z - q.z)) / .6);
    }
    return clamp(thick, 0, 1);
  }

  const refill = p => { for (const id of Object.keys(WEAPONS)) Object.assign(p.inv[id], ammo(WEAPONS[id])); p.reload = null; };

  globalThis.ArenaSim = Object.freeze({ createWorld, createPlayer, step, cone, recoilAt, sprayIndex, viewOffset, damage,
    hitBody, headCentre, direction, eyeAt, eyeHeight, maxSpeed, switchTo, startReload, secondary, fire, press, update, refill, wound,
    launch, fly, due, throwNade, stepNades, flashTime, heRaw, heDamage, makeSmoke, smokeScale, smokeDepth, smokeAt });
})();
