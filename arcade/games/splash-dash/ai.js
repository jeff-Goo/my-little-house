/* AI racers. A brain only produces the same input a human would; the racer is stepped by
   DashPhysics.step(). It follows the course waypoints with simple reflexes (jump at edges, dive the
   marked gaps), and before committing it tries its plan on a clone, falling back to jumping, waiting
   or sidestepping. Needs course.js and physics.js.
   DashAI races the classic track; forCourse(C) gives the same API bound to another. */
(() => {
  'use strict';
  // risk: which stages take the risk line. react: frames of delay. slip: chance to skip looking ahead.
  const make = (id, name, shirt, hat, team, react, slip, risk) =>
    Object.freeze({ id, name, shirt, hat, team, react, slip, risk: Object.freeze(risk) });
  const PERSONALITIES = Object.freeze([
    make('steady', '稳稳', '#2e9e6b', 'duck', 'girls', 2, 0, []),
    make('rush', '冲冲', '#e8503a', 'shark', 'boys', 2, 0.03, [1, 3]),
    make('dizzy', '晕晕', '#8b5cf6', 'shower', 'girls', 6, 0.08, []),
    make('wave', '浪浪', '#1d8fe1', 'snorkel', 'boys', 3, 0.05, [2, 5]),
    make('melon', '瓜瓜', '#3fae49', 'melon', 'girls', 5, 0.06, [3]),
    make('captain', '鸭队长', '#f5a623', 'cap', 'boys', 3, 0.04, [1]),
  ]);
  // Never hesitates and never errs: the yardstick the course is proven with.
  const PRO = Object.freeze({ ...make('pro', '教练', '#ffffff', 'cap', 'none', 0, 0, []) });
  const personality = id => (typeof id === 'object' && id) || PERSONALITIES.find(p => p.id === id) || PRO;

  // Catch-up: at most 6% quicker when well behind the leader, never slower.
  const boost = (z, leaderZ) => 1 + 0.06 * Math.max(0, Math.min(1, (leaderZ - z - 8) / 30));

  const bound = new Map();
  const forCourse = C => {
    if (!bound.has(C)) bound.set(C, bind(C));
    return bound.get(C);
  };

  function bind(C) {
    const Ph = globalThis.DashPhysics.forCourse(C), DT = Ph.DT;

    const route = risk => C.STAGES.flatMap((stage, i) => C.WAYPOINTS[risk.includes(stage.n) ? 'risk' : 'main'][i]);

    function nextIndex(points, s, from) {
      let i = from;
      while (i < points.length - 1 && s.z >= points[i].z - 0.45 && s.st !== 'bubble') i++;
      return i;
    }

    // One frame of a plan: { off, wait, back, jumpAt, diveAt, pace, low, frame, index, dived }.
    function reflex(points, s, plan, t, world) {
      plan.index = nextIndex(points, s, plan.index);
      const frame = plan.frame++, wp = points[plan.index], input = { mx: 0, mz: 0, jump: false, dive: false, crouch: false, prone: false };
      const dx = wp.x + plan.off - s.x, dz = wp.z - s.z, d = Math.hypot(dx, dz) || 1;
      const waiting = frame < plan.wait;
      if (!waiting) {
        const mag = plan.pace * Math.min(1, Math.max(0.25, d / 1.2));
        input.mx = dx / d * mag;
        input.mz = dz / d * mag;
      }
      if (frame < plan.back) input.mz = -0.7;
      // Duck for what the plan says, and always for what hangs just ahead.
      let low = plan.low;
      for (let ahead = 0; ahead <= 1.6; ahead += 0.4) {
        const room = C.clearance(s.x + dx / d * ahead, s.z + dz / d * ahead);
        low = Math.max(low, room < Ph.P.crouchHeight ? Ph.PRONE : room < Ph.P.height ? Ph.CROUCH : Ph.STAND);
      }
      if (s.ground && s.posture !== low && !(s.st === 'skid' && low)) {
        if (low === Ph.PRONE || (!low && s.posture === Ph.PRONE)) input.prone = !s.px;
        else input.crouch = !s.pc;
      }
      // A shut gate just ahead: walk up to its button, face it and punch.
      const gate = C.SHUTTERS.find(g => s.z < g.z0 && s.z > g.z0 - 1.6 && Math.abs(s.y - g.y) < 1 && !C.gateOpen(g, t, world));
      if (gate) {
        const b = C.BUTTONS[gate.button], side = Math.sign(b.x) || -1, ex = -s.x, ez = b.z - s.z;
        if (Math.abs(ez) > 0.3 || Math.abs(ex) > 0.45) {
          const far = Math.hypot(ex, ez), mag = Math.min(1, Math.max(0.2, far / 1.2));
          input.mx = ex / far * mag; input.mz = ez / far * mag;
        } else {
          input.mx = side * 0.12; input.mz = 0;
          input.punch = Math.sin(s.yaw) * side > 0.9 && !s.punchWait && !s.pk;
        }
        return input;
      }
      if (s.ground) {
        plan.dived = false;
        let jump = plan.jumpAt >= 0 && frame >= plan.jumpAt;
        if (!waiting && frame >= plan.back) {
          // Is there floor just ahead? Balls count: stepping onto one is a jump.
          const under = C.surface(s.x + dx / d * 0.5, s.z + dz / d * 0.5, t, s.y + 1.7, true);
          if (!under || under.y < s.y - 0.6 || under.y > s.y + Ph.P.step) jump = true;
        }
        if (jump && !s.pj) { input.jump = true; if (s.posture === Ph.STAND) plan.jumpAt = -1; }
      } else {
        input.jump = s.vy > 0;
        if (((wp.dive && s.vy < 1) || (plan.diveAt >= 0 && frame >= plan.diveAt)) && !plan.dived && s.st === 'air' && !s.bounced) {
          input.dive = true;
          plan.dived = true;
          plan.diveAt = -1;
        }
      }
      return input;
    }

    const planOf = (index, extra) => ({ off: 0, wait: 0, back: 0, jumpAt: -1, diveAt: -1, pace: 1, low: 0, frame: 0, index, dived: false, ...extra });
    const OPTIONS = [
      {}, { jumpAt: 0 }, { jumpAt: 9 }, { wait: 14 }, { off: -2 }, { off: 2 }, { wait: 36 }, { pace: 0.55 },
      { jumpAt: 0, off: -2 }, { jumpAt: 0, off: 2 }, { back: 20 }, { off: -4 }, { off: 4 }, { jumpAt: 18 }, { wait: 66 },
      { jumpAt: 0, diveAt: 20 }, { diveAt: 0 }, { wait: 100 }, { jumpAt: 0, wait: 30 }, { jumpAt: 20, wait: 66 },
      { low: 1 }, { low: 2 }, { low: 1, wait: 24 }, { low: 2, wait: 40 }, { low: 1, off: -2 }, { low: 1, off: 2 },
    ];

    // Try a plan on a clone. Higher is better; a clean, grounded end scores at least SAFE.
    const SAFE = 1e5, AHEAD = 90, LIMIT = 260;
    function trial(points, state, plan, t, seed, world) {
      const s = Ph.clone(state), p = { ...plan }, falls = s.falls, bonks = s.bonks;
      // A punch in the look-ahead opens its gate there, not in the real race.
      const w = world && C.SHUTTERS.length ? { stops: world.stops.slice(), burst: world.burst } : world;
      let f = 0;
      for (; f < LIMIT && !s.done; f++) {
        // Past the horizon, carry on only until there is something underfoot.
        if (f >= AHEAD && f >= p.wait + 30 && (s.ground || s.bounced) && s.st !== 'slide') break;
        const at = t + (f + 1) * DT;
        Ph.step(s, reflex(points, s, p, at, w), at, seed, w);
        if (w !== world && s.hitKind === 'button') Ph.record(w, 'button', s.hitId, at);
        if (s.falls > falls) return { value: f - 2 * SAFE, clean: false };
        if (s.bonks > bonks) return { value: f - SAFE, clean: false };
      }
      const wp = points[p.index];
      const settled = s.ground || s.done || s.bounced || s.st === 'rope';
      const value = (settled ? SAFE : 0) + (s.done ? 5000 - f : 0) + p.index * 30 + s.z + (s.st === 'rope' ? 20 : 0)
        - Math.abs(s.x - wp.x) * 0.3 + (s.y - state.y) * 0.2;
      return { value, clean: settled };
    }

    function create(id = 'pro', { seed = 1, slot = 0 } = {}) {
      const who = personality(id), points = route(who.risk);
      let plan = planOf(0), checkAt = 0, rolls = 0, delay = 0, held = null, falls = 0;
      const roll = () => C.unit(seed + slot * 7919, ++rolls);

      function think(s, t, courseSeed, world) {
        // Candidates start from what has really happened: a dive already spent stays spent.
        const dived = plan.dived, index = plan.index, forward = trial(points, s, planOf(index, { dived }), t, courseSeed, world);
        // Nothing in the way and getting somewhere: no need to weigh anything else.
        if (forward.clean && (points[index].z - s.z < 0.5 || forward.value - SAFE - index * 30 > s.z + 2)) return planOf(index, { dived });
        let best = planOf(index, { dived }), bestValue = forward.value;
        // Keeping on with the plan in hand is always a candidate, so a safe line once found is not lost.
        const current = plan.frame ? trial(points, s, plan, t, courseSeed, world) : null;
        if (current && current.value > bestValue) { best = { ...plan }; bestValue = current.value; }
        const m = C.KIND.melons, wide = s.z > m.z0 - 1 && s.z < m.z1 + 1;
        for (const option of OPTIONS.slice(1)) {
          if (!wide && Math.abs(option.off || 0) > 2) continue;
          if (!s.ground && (option.jumpAt !== undefined || option.wait || option.back)) continue;
          const candidate = planOf(index, { ...option, dived }), result = trial(points, s, candidate, t, courseSeed, world);
          // Ties go to the earlier option.
          if (result.value > bestValue + 0.4) { best = candidate; bestValue = result.value; }
        }
        return best;
      }

      // The input for the step that ends at course time t.
      function input(s, t, courseSeed = 0, world = null) {
        if (s.done) return { mx: 0, mz: 0, jump: false, dive: false };
        if (s.st === 'bubble' || s.falls !== falls) {
          falls = s.falls;
          const at = C.CHECKPOINTS[s.cp].spawn;
          plan = planOf(Math.max(0, points.findIndex(p => p.z > at.z + 0.5)));
        }
        if (s.st === 'bubble' || s.st === 'rope' || s.st === 'tumble') return { mx: 0, mz: 0, jump: false, dive: false };
        plan.index = nextIndex(points, s, plan.index);
        // Keep a committed jump or dive; otherwise look again every few frames.
        const pending = (plan.jumpAt >= 0 && plan.frame <= plan.jumpAt) || (plan.diveAt >= 0 && plan.frame <= plan.diveAt);
        if (!pending && (plan.frame === 0 || plan.frame >= checkAt)) {
          if (who.slip && roll() < who.slip) { plan = planOf(plan.index, { dived: plan.dived }); checkAt = 6; }   // not looking
          else {
            plan = think(s, t - DT, courseSeed, world);
            checkAt = plan.frame + 6;
            if (who.react) delay = Math.floor(roll() * (who.react + 1));
          }
        }
        // Fading pads get everyone's full attention: no reaction lag near them.
      if (C.KIND.pad.some(p => Math.abs(p.z - s.z) < 6 && Math.abs(p.y - s.y) < 2.5)) delay = 0;
      // Reaction time: for a few frames the hands still do what they were doing.
        if (delay > 0 && held) {
          delay--;
          return { ...held, jump: held.jump && !(s.ground && s.pj), dive: false, crouch: false, prone: false };
        }
        held = reflex(points, s, plan, t, world);
        return held;
      }

      return Object.freeze({ who, points, input });
    }

    return Object.freeze({ PERSONALITIES, PRO, create, boost, route, forCourse });
  }

  globalThis.DashAI = forCourse(globalThis.DashCourse);
})();
