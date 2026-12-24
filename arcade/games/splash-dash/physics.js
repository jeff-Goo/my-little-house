/* One racer, stepped at a fixed 60 Hz. Humans and AI use this same step(). The state is flat (numbers,
   strings, booleans), so clone() is a shallow copy and the AI can look ahead. step() never changes the
   world: a punch only reports what it hit, and whoever runs the race records it. Needs course.js.
   DashPhysics runs the classic track; forCourse(C) gives the same API bound to another. */
(() => {
  'use strict';
  const bound = new Map();
  const forCourse = C => {
    if (!bound.has(C)) bound.set(C, make(C));
    return bound.get(C);
  };

  function make(C) {
    const DT = 1 / 60;
    const P = Object.freeze({
      run: 7.2, gravity: 26, jump: 9.2, coyote: 0.12, buffer: 0.14, cut: 0.5,
      dive: 11.5, diveTime: 0.45, diveLift: 2.6, diveHop: 3.6, diveCooldown: 0.8, slide: 0.35, slideFrom: 8, slideTo: 2,
      knock: 9, knockUp: 4, tumble: 0.45, bonkImmune: 0.8, bubble: 0.9, waterImmune: 1,
      bounce: 12.5, zip: 1.2, radius: 0.35, step: 0.35, shove: 1.5,
      height: 1.85, crouchHeight: 1.12, proneHeight: 0.58, diveHeight: 0.8,
      crouchRun: 4.4, proneRun: 3.4, skid: 9.4, skidTime: 0.42, skidFrom: 4.5,
      punch: 0.38, punchCooldown: 0.65, punchReach: 1.5, rush: 1.1, rushBoost: 1.35,
      friendKnock: 4.5, friendUp: 2.5, friendImmune: 1.8,
    });
    // What the net sends; the index is the code.
    const STATES = Object.freeze(['run', 'air', 'dive', 'slide', 'tumble', 'bubble', 'rope', 'done', 'skid']);
    const STAND = 0, CROUCH = 1, PRONE = 2;
    const HEIGHTS = Object.freeze([P.height, P.crouchHeight, P.proneHeight]);

    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const approach = (v, target, by) => (v < target ? Math.min(target, v + by) : Math.max(target, v - by));

    // What players have done to the course: panic-button stops and burst melons.
    const newWorld = () => ({ stops: C.BUTTONS.map(() => null), burst: {} });
    function record(world, kind, id, t) {
      if (kind === 'button' && C.BUTTONS[id]) {
        const old = world.stops[id];
        world.stops[id] = { from: old && t < old.until ? Math.min(old.from, t) : t, until: t + C.STOP_SECONDS };
      } else if (kind === 'melon') world.burst[id] = 1;
    }

    function create({ checkpoint = 0, slot = 0 } = {}) {
      const cp = clamp(checkpoint | 0, 0, C.CHECKPOINTS.length - 1), at = C.CHECKPOINTS[cp].spawn;
      return {
        x: at.x + (cp ? 0 : ((slot % 3) - 1) * 1.6), y: at.y, z: at.z - (cp ? 0 : Math.floor(slot / 3) * 1.4),
        vx: 0, vy: 0, vz: 0, yaw: 0, ground: true, st: 'run', stT: 0, coyote: 0, buffer: 0,
        pj: false, pd: false, pc: false, px: false, pk: false, posture: STAND,
        diveWait: 0, immune: 0, bounced: false, punchT: 0, punchWait: 0, landed: false, hitKind: '', hitId: 0,
        rush: 0, friendImmune: 0,
        cp, falls: 0, bonks: 0, ev: 0, event: '', boost: 1,
        fromX: 0, fromY: 0, fromZ: 0, time: 0, done: false, finishTime: 0,
      };
    }
    const clone = s => ({ ...s });

    const enter = (s, st) => { s.st = st; s.stT = 0; };
    const emit = (s, name, counted) => { s.event = name; if (counted) s.ev++; };

    // How tall the body is right now.
    const height = s => (s.st === 'dive' ? P.diveHeight : s.st === 'slide' ? P.proneHeight : HEIGHTS[s.posture]);

    // Is there room for a body this tall where the racer is?
    function fits(s, tall) {
      for (const o of C.OVERHEADS) {
        const r = P.radius * 0.9;
        if (s.x < o.x0 - r || s.x > o.x1 + r || s.z < o.z0 - r || s.z > o.z1 + r) continue;
        const base = C.overheadBase(o, s.z);
        if (s.y < base + o.top && s.y + tall > base + o.clear) return false;
      }
      return true;
    }
    // Take the tallest posture that fits, up to the one asked for.
    function rise(s, want = STAND) {
      let posture = want;
      while (posture < PRONE && !fits(s, HEIGHTS[posture])) posture++;
      s.posture = posture;
    }

    // Standing on something that moves: go with it.
    function ride(s, t) {
      const under = C.surface(s.x, s.z, t - DT, s.y + 0.05);
      const o = under?.ref;
      if (!o || Math.abs(under.y - s.y) > 0.1) return;
      if (o.type === 'turntable' || o.type === 'carousel') {
        const a = o.omega * DT, dx = s.x - o.x, dz = s.z - o.z;
        s.x = o.x + dx * Math.cos(a) - dz * Math.sin(a);
        s.z = o.z + dx * Math.sin(a) + dz * Math.cos(a);
      } else if (o.type === 'geyser') s.y = C.geyserTop(o, t);
    }

    // Only a touch of drag on the soft surfaces: running stays snappy.
    const GRIP = Object.freeze({ turntable: 0.85, carousel: 0.9, ledge: 0.85, lily: 0.92 });
    function speedMod(s, under) {
      let k = clamp(s.boost, 1, 1.06) * (GRIP[under?.ref.type || under?.ref.kind] || 1);
      const b = C.BOOSTER;
      if (s.z > b.z0 && s.z < b.z1) {
        k *= s.x >= b.x0 && s.x <= b.x1 ? 1.3 : 0.82;                       // booster strip, else wet uphill
      }
      return s.rush > 0 ? k * P.rushBoost : k;
    }

    // Push out of a rectangle along the shallowest side.
    function eject(s, x0, x1, z0, z1) {
      const r = P.radius;
      const west = s.x - (x0 - r), east = x1 + r - s.x, south = s.z - (z0 - r), north = z1 + r - s.z;
      const least = Math.min(west, east, south, north);
      if (south === least) s.z = z0 - r; else if (north === least) s.z = z1 + r;
      else if (west === least) s.x = x0 - r; else s.x = x1 + r;
    }

    // Keep the body out of the sides of anything taller than a step, and out from under what is too low.
    function collide(s, t, world) {
      const r = P.radius, tall = height(s);
      for (const d of C.solidsAt(s.z)) {
        if (s.z < d.z0 - r || s.z > d.z1 + r || s.x < d.x0 - r || s.x > d.x1 + r) continue;
        const top = C.solidTop(d, clamp(s.z, d.z0, d.z1));
        if (s.y >= top - P.step || s.y + tall <= top - 1.2) continue;
        eject(s, d.x0, d.x1, d.z0, d.z1);
      }
      for (const o of C.OVERHEADS) {
        if (s.z < o.z0 - r || s.z > o.z1 + r || s.x < o.x0 - r || s.x > o.x1 + r) continue;
        const base = C.overheadBase(o, s.z);
        if (s.y >= base + o.top || s.y + tall <= base + o.clear) continue;
        eject(s, o.x0, o.x1, o.z0, o.z1);
      }
      for (const g of C.SHUTTERS) {
        if (s.z < g.z0 - r || s.z > g.z1 + r || s.x < g.x0 - r || s.x > g.x1 + r) continue;
        if (s.y >= g.y + g.top || s.y + tall <= g.y || C.gateOpen(g, t, world)) continue;
        eject(s, g.x0, g.x1, g.z0, g.z1);
      }
      for (const o of C.KIND.geyser) {
        const top = C.geyserTop(o, t), dx = s.x - o.x, dz = s.z - o.z, d = Math.hypot(dx, dz);
        if (d >= o.r + r || d < 1e-6 || s.y >= top - P.step || s.y + tall <= top - 0.6) continue;
        s.x = o.x + dx / d * (o.r + r);
        s.z = o.z + dz / d * (o.r + r);
      }
    }

    function bounceOnBalls(s, t, prevY) {
      for (const o of C.KIND.ball) {
        if (Math.abs(s.z - o.z) > 2.6) continue;
        const b = C.ballAt(o, t), dx = s.x - b.x, dz = s.z - b.z, d = Math.hypot(dx, dz);
        if (d >= b.r + 0.1) continue;
        const top = b.y + Math.sqrt(Math.max(0, b.r * b.r - Math.min(d, b.r * 0.85) ** 2));
        if (s.vy <= 0 && s.y <= top && prevY >= top - 0.45) {
          s.y = top;
          s.vy = P.bounce;
          s.ground = false;
          s.bounced = true;
          s.coyote = 0;
          s.posture = STAND;
          if (s.st !== 'tumble') enter(s, 'air');
          emit(s, 'bounce', true);
        } else if (s.y < top - 0.45 && d > 1e-6) {                          // the side of a ball is soft
          s.x = b.x + dx / d * (b.r + 0.1);
          s.z = b.z + dz / d * (b.r + 0.1);
        }
      }
    }

    // Is (x, z) inside the fist's reach? `pad` is the target's own size.
    function reaches(s, x, z, pad) {
      const dx = x - s.x, dz = z - s.z, fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
      const along = dx * fx + dz * fz, across = Math.abs(dx * fz - dz * fx);
      return along > -0.2 && along <= P.punchReach + pad && across <= 0.45 + pad;
    }

    // What this frame of a punch hits: a panic button, a cracked melon or the golden bell.
    function strike(s, t, seed, world) {
      for (const b of C.BUTTONS) {
        if (Math.abs(s.y - b.y) > 1.3 || !reaches(s, b.x, b.z, 0.35)) continue;
        return land(s, 'button', b.i);
      }
      const m = C.KIND.melons;
      if (s.z > m.z0 - 2 && s.z < m.z1 + 2) {
        const life = (m.z1 - m.z0) / m.speed, age = (m.z1 - s.z) / m.speed;
        for (let wave = Math.floor((t - age - 0.4) / m.period); wave * m.period <= t; wave++) {
          const z = m.z1 - m.speed * (t - wave * m.period);
          if (t - wave * m.period > life || z > m.z1 || Math.abs(s.y - C.rampY(z)) > 1.4) continue;
          for (const lane of C.melonLanes(seed, wave)) {
            const id = C.melonId(wave, lane);
            if (world?.burst[id] || !C.cracked(seed, wave, lane) || !reaches(s, C.LANES[lane], z, m.r)) continue;
            s.rush = P.rush;
            return land(s, 'melon', id);
          }
        }
      }
      const bell = C.FINISH.bell;
      if (s.cp === 4 && Math.abs(s.y - C.FINISH.y) < 1.5 && reaches(s, bell.x, bell.z, 0.9)) {
        land(s, 'bell', 0);
        finish(s, t);
      }
    }
    function land(s, kind, id) {
      s.landed = true;
      s.hitKind = kind;
      s.hitId = id;
    }

    // The direction of whatever just hit, or null.
    function hazard(s, t, seed, world) {
      const r = P.radius, tall = height(s);
      for (const o of C.KIND.sweeper) {
        if (Math.abs(s.z - o.z) > o.len + 1 || s.y >= o.y + o.hi || s.y + tall <= o.y + o.lo || s.y < o.y - 0.6) continue;
        const a = C.pose(o, t, seed).angle, ux = Math.cos(a), uz = Math.sin(a), dx = s.x - o.x, dz = s.z - o.z;
        const along = dx * ux + dz * uz, across = dz * ux - dx * uz;
        if (along < 0.5 || along > o.len || Math.abs(across) > r + 0.15) continue;
        const turn = Math.sign(o.omega);
        return [-uz * turn, ux * turn];
      }
      for (const o of C.KIND.glove) {
        if (Math.abs(s.z - o.z) > 0.6 + r || s.y > o.y + 1.6 || s.y < o.y - 0.6) continue;
        const g = C.glove(o, t, seed, world);
        if (g.ext > 0.35 && s.x - r < g.tip && s.x > o.x) return [1, 0];
      }
      // Melons roll over the crawl tunnel.
      const m = C.KIND.melons;
      if (s.z > m.z0 - 1 && s.z < m.z1 + 1 && Math.abs(s.x) < 5.5 && !(C.clearance(s.x, s.z) >= tall && C.clearance(s.x, s.z) < 1)) {
        const life = (m.z1 - m.z0) / m.speed;
        // Only the waves that can be at this z.
        const age = (m.z1 - s.z) / m.speed;
        for (let wave = Math.floor((t - age - 0.2) / m.period); wave * m.period <= t; wave++) {
          const z = m.z1 - m.speed * (t - wave * m.period);
          if (t - wave * m.period > life || z > m.z1 || Math.abs(s.z - z) > m.r + 0.25) continue;
          if (s.y > C.rampY(z) + 1.15) continue;
          for (const lane of C.melonLanes(seed, wave))
            if (Math.abs(s.x - C.LANES[lane]) < m.r + 0.2 && !world?.burst[C.melonId(wave, lane)]) return [0, -1];
        }
      }
      return null;
    }

    function fall(s) {
      s.falls++;
      s.fromX = s.x; s.fromY = C.WATER_Y; s.fromZ = s.z;
      s.y = C.WATER_Y; s.vx = s.vy = s.vz = 0;
      s.ground = false;
      s.posture = STAND;
      s.punchT = s.rush = 0;
      enter(s, 'bubble');
      emit(s, 'splash', true);
    }

    // A bubble carries the racer back to the latest checkpoint.
    function bubble(s) {
      const at = C.CHECKPOINTS[s.cp].spawn, u = Math.min(1, s.stT / P.bubble);
      s.x = s.fromX + (at.x - s.fromX) * u;
      s.z = s.fromZ + (at.z - s.fromZ) * u;
      s.y = s.fromY + (at.y - s.fromY) * u + Math.sin(u * Math.PI) * 3;
      if (u < 1) return;
      s.x = at.x; s.y = at.y; s.z = at.z; s.yaw = 0;
      s.ground = true; s.immune = P.waterImmune; s.pj = s.pd = false; s.bounced = false;
      enter(s, 'run');
    }

    function zip(s) {
      const to = C.KIND.rope.to, u = Math.min(1, s.stT / P.zip);
      s.x = s.fromX + (to.x - s.fromX) * u;
      s.y = s.fromY + (to.y - s.fromY) * u + Math.sin(u * Math.PI) * 1.5;
      s.z = s.fromZ + (to.z - s.fromZ) * u;
      if (u < 1) return;
      s.y = to.y; s.ground = true; s.vx = s.vy = s.vz = 0;
      enter(s, 'run');
    }

    function finish(s, t) {
      s.cp = 5;
      s.done = true;
      s.finishTime = t;
      s.vx = s.vy = s.vz = 0;
      s.posture = STAND;
      s.punchT = 0;
      enter(s, 'done');
      emit(s, 'finish');
    }

    function progress(s, t) {
      if (!s.ground || s.st === 'tumble') return;
      for (let i = C.CHECKPOINTS.length - 2; i > s.cp; i--) {
        const c = C.CHECKPOINTS[i];
        if (s.z >= c.z && s.z <= c.z + 12 && Math.abs(s.y - c.spawn.y) < 0.6) {
          s.cp = i;
          emit(s, 'checkpoint');
          break;
        }
      }
      // The bell only counts after every checkpoint. Running into the clapper always works.
      if (s.cp === 4 && s.z >= C.FINISH.z + 0.8 && Math.abs(s.y - C.FINISH.y) < 0.6 && Math.abs(s.x) <= 4) finish(s, t);
    }

    // C and X toggle; a press while sprinting slides.
    function postures(s, crouch, prone) {
      if (crouch && !s.pc && s.ground) {
        if (s.st === 'skid') { enter(s, 'run'); rise(s); }
        else if (s.posture === CROUCH) rise(s);
        else {
          const sprint = s.posture === STAND && s.st === 'run' && Math.hypot(s.vx, s.vz) > P.skidFrom;
          s.posture = CROUCH;
          if (sprint) { s.yaw = Math.atan2(s.vx, s.vz); enter(s, 'skid'); emit(s, 'skid'); }
        }
      }
      if (prone && !s.px && s.ground) {
        if (s.posture === PRONE) rise(s);
        else { if (s.st === 'skid') enter(s, 'run'); s.posture = PRONE; }
      }
      s.pc = crouch;
      s.px = prone;
    }

    /* input: { mx, mz, jump, dive, crouch, prone, punch } with mx/mz in course axes (-1..1) and the rest
       held buttons. t: course time at the END of this step. Mutates and returns `s`; s.event names what
       happened during this step and s.hitKind/hitId what a punch landed on. */
    function step(s, input = {}, t = s.time + DT, seed = 0, world = null) {
      s.event = '';
      s.hitKind = '';
      s.time = t;
      if (s.done) return s;
      s.stT += DT;
      if (s.st === 'bubble') { bubble(s); return s; }
      if (s.st === 'rope') { zip(s); return s; }
      s.immune = Math.max(0, s.immune - DT);
      s.friendImmune = Math.max(0, s.friendImmune - DT);
      s.diveWait = Math.max(0, s.diveWait - DT);
      s.buffer = Math.max(0, s.buffer - DT);
      s.punchT = Math.max(0, s.punchT - DT);
      s.punchWait = Math.max(0, s.punchWait - DT);
      s.rush = Math.max(0, s.rush - DT);
      if (s.ground) ride(s, t);

      let mx = clamp(+input.mx || 0, -1, 1), mz = clamp(+input.mz || 0, -1, 1);
      const length = Math.hypot(mx, mz);
      if (length > 1) { mx /= length; mz /= length; }
      const jump = !!input.jump, dive = !!input.dive, punch = !!input.punch;

      if (s.st === 'tumble') {
        if (s.ground) { s.vx = approach(s.vx, 0, 10 * DT); s.vz = approach(s.vz, 0, 10 * DT); }
        if (s.stT >= P.tumble) { enter(s, s.ground ? 'run' : 'air'); s.immune = P.bonkImmune; rise(s); }
        s.pc = !!input.crouch;
        s.px = !!input.prone;
      } else {
        postures(s, !!input.crouch, !!input.prone);
        // While low, Space stands up instead of jumping.
        if (jump && !s.pj) {
          if (s.posture !== STAND && s.ground) { if (s.st === 'skid') enter(s, 'run'); rise(s); }
          else s.buffer = P.buffer;
        }
        if (punch && !s.pk && !s.punchWait) {
          s.punchT = P.punch;
          s.punchWait = P.punchCooldown;
          s.landed = false;
          emit(s, 'punch');
        }
        if (dive && !s.pd && (s.st === 'run' || s.st === 'air' || s.st === 'skid') && !s.diveWait) {
          const dx = length > 0.1 ? mx / Math.hypot(mx, mz) : Math.sin(s.yaw), dz = length > 0.1 ? mz / Math.hypot(mx, mz) : Math.cos(s.yaw);
          s.vx = dx * P.dive; s.vz = dz * P.dive;
          s.vy = s.ground ? P.diveHop : P.diveLift;
          s.yaw = Math.atan2(dx, dz);
          s.ground = false; s.bounced = false; s.coyote = 0; s.diveWait = P.diveCooldown; s.posture = STAND;
          enter(s, 'dive');
          emit(s, 'dive');
        }
        if (s.st === 'dive') {
          if (s.stT >= P.diveTime) { enter(s, 'air'); rise(s); }
        } else if (s.st === 'slide') {
          const speed = P.slideFrom + (P.slideTo - P.slideFrom) * Math.min(1, s.stT / P.slide);
          s.vx = Math.sin(s.yaw) * speed; s.vz = Math.cos(s.yaw) * speed;
          if (s.stT >= P.slide) { enter(s, 'run'); rise(s); }
        } else if (s.st === 'skid') {
          s.vx = Math.sin(s.yaw) * P.skid; s.vz = Math.cos(s.yaw) * P.skid;
          if (s.stT >= P.skidTime) enter(s, 'run');
        } else {
          const pace = s.posture === PRONE ? P.proneRun : s.posture === CROUCH ? P.crouchRun : P.run;
          const max = pace * speedMod(s, s.ground ? C.surface(s.x, s.z, t, s.y + 0.05) : null);
          const accel = (s.ground ? 60 : 28) * DT;
          s.vx = approach(s.vx, mx * max, accel);
          s.vz = approach(s.vz, mz * max, accel);
          if (length > 0.1) s.yaw = Math.atan2(mx, mz);
        }
        // Jump: buffered before landing, forgiven just after an edge.
        if (s.buffer > 0 && (s.ground || s.coyote > 0) && s.st !== 'dive' && s.posture === STAND) {
          s.vy = P.jump;
          s.ground = false; s.bounced = false; s.coyote = 0; s.buffer = 0;
          enter(s, 'air');
          emit(s, 'jump');
        } else if (!jump && s.pj && s.vy > 0 && s.st === 'air' && !s.bounced) s.vy *= P.cut;
      }
      s.pj = jump;
      s.pd = dive;
      s.pk = punch;

      const wasGround = s.ground, prevY = s.y;
      s.vy -= P.gravity * DT;
      s.x += s.vx * DT;
      s.z += s.vz * DT;
      collide(s, t, world);
      s.y += s.vy * DT;

      const under = C.surface(s.x, s.z, t, prevY + P.step + (wasGround ? 0.1 : 0));
      const landed = under && s.vy <= 0 && s.y <= under.y;
      const snapped = under && wasGround && s.vy <= 0 && s.y - under.y <= 0.45;
      if (landed || snapped) {
        s.y = under.y;
        s.vy = 0;
        s.ground = true;
        s.bounced = false;
        s.coyote = 0;
        if (s.st === 'dive') { enter(s, 'slide'); emit(s, 'slide'); }
        else if (s.st === 'air') enter(s, 'run');
      } else {
        s.ground = false;
        if (wasGround) {
          s.coyote = P.coyote;
          if (s.st === 'run' || s.st === 'skid') { enter(s, 'air'); rise(s); }
        } else s.coyote = Math.max(0, s.coyote - DT);
      }
      bounceOnBalls(s, t, prevY);

      const rope = C.KIND.rope;
      if (rope && (s.st === 'dive' || s.st === 'air') && s.y >= rope.y0 && s.y <= rope.y1 && Math.hypot(s.x - rope.x, s.z - rope.z) <= rope.r) {
        s.fromX = s.x; s.fromY = s.y; s.fromZ = s.z; s.yaw = 0;
        s.vx = s.vy = s.vz = 0;
        s.posture = STAND;
        enter(s, 'rope');
        emit(s, 'rope');
        return s;
      }

      // The fist is out for a moment in the middle of the swing, and beats whatever it meets.
      const swung = P.punch - s.punchT;
      if (s.punchT > 0 && !s.landed && swung >= 0.04 && swung <= 0.26 && s.st !== 'tumble') strike(s, t, seed, world);
      if (s.done) return s;

      if (s.immune <= 0 && s.st !== 'tumble') {
        const hit = hazard(s, t, seed, world);
        if (hit) {
          tumble(s, hit[0] * P.knock, hit[1] * P.knock, P.knockUp);
          s.bonks++;
        }
      }
      if (s.y < C.WATER_Y + 0.1) fall(s);
      else progress(s, t);
      return s;
    }

    function tumble(s, vx, vz, vy) {
      s.vx = vx; s.vz = vz; s.vy = vy;
      s.ground = false; s.coyote = s.buffer = 0; s.bounced = true;
      s.punchT = 0;
      s.posture = STAND;
      enter(s, 'tumble');
      emit(s, 'bonk', true);
    }

    // A friend's punch: a comedy tumble, never twice within 1.8 s. Returns whether it took.
    function knock(s, dx, dz) {
      const d = Math.hypot(dx, dz);
      if (s.done || s.friendImmune > 0 || s.immune > 0 || s.st === 'tumble' || s.st === 'bubble' || s.st === 'rope' || !(d > 0)) return false;
      tumble(s, dx / d * P.friendKnock, dz / d * P.friendKnock, P.friendUp);
      s.friendImmune = P.friendImmune;
      return true;
    }

    // Racers jostle but never decide each other's race: only `s` moves, and only gently.
    function shove(s, others) {
      if (s.done || s.st === 'bubble' || s.st === 'rope') return s;
      for (const o of others) {
        const dx = s.x - o.x, dz = s.z - o.z, d = Math.hypot(dx, dz);
        if (d >= P.radius * 2 || d < 1e-6 || Math.abs(s.y - o.y) > 1.2) continue;
        const push = P.shove * (1 - d / (P.radius * 2)) * DT;
        s.x += dx / d * push;
        s.z += dz / d * push;
      }
      return s;
    }

    const score = (seconds, falls) => Math.max(100, Math.round(2000 - 12 * seconds - 40 * falls));
    const medal = (seconds, par) => {
      const [gold, silver, bronze] = Array.isArray(par) ? par : C.medals;
      return seconds <= gold ? 'gold' : seconds <= silver ? 'silver' : seconds <= bronze ? 'bronze' : 'finisher';
    };

    return Object.freeze({
      DT, P, STATES, STAND, CROUCH, PRONE, create, clone, step, shove, knock, height, fits, reaches, newWorld, record, score, medal, forCourse, course: C,
    });
  }

  globalThis.DashPhysics = forCourse(globalThis.DashCourse);
})();
