/* Solo play: one pair of hands, two characters. Q / Tab swaps; E toggles the other one between
   follow and hold. A follower replays the leader's breadcrumbs, and before taking any step it tries it
   on a copy of the room: it refuses anything that would kill it or work a mechanism, so it never
   solves a puzzle for you. Needs physics.js. No DOM. */
(() => {
  'use strict';
  const Ph = globalThis.FireIcePhysics;
  const other = el => (el === 'fire' ? 'ice' : 'fire');
  const still = () => ({ left: false, right: false, jump: false, use: false });
  const GAP = 1.2, CRUMB = 0.25, KEEP = 400, SETTLE = 90;
  const HOPS = [12, 24, 40];             // frames a jump keeps its direction held
  // Frame `f` of a move: direction and jump for `hold` frames, then only the jump button.
  const frameOf = (move, f) => (f < move.hold ? { ...move.keys } : { ...still(), jump: move.keys.jump });

  function create(active = 'fire') {
    let mode = 'follow', trail = [], plan = null, age = 0;
    const forget = () => { trail = []; plan = null; };

    // Would this move end well? Returns where it comes to rest, or null. The follower later plays
    // exactly the frames tried here.
    function attempt(s, el, move) {
      const c = Ph.clone(s);
      const before = { crates: c.crates.map(k => k.x), plates: c.plates.map(p => p.down), lit: c.detectors.map(d => d.lit) };
      for (let f = 0; f < move.hold + SETTLE; f++) {
        Ph.step(c, { [el]: frameOf(move, f) }, { own: [el], judge: false });
        const p = c.players[el];
        if (c.dead || Ph.deadly(c, p)) return null;
        if (c.crates.some((k, i) => Math.abs(k.x - before.crates[i]) > 0.01)) return null;
        // Stepping onto a free plate or into a beam that lights a stone would be solving.
        if (c.plates.some((q, i) => q.down && !before.plates[i]) || c.detectors.some((d, i) => d.lit !== before.lit[i])) return null;
        if (f >= move.hold && p.ground && Math.abs(p.vx) < 0.01) break;
      }
      const p = c.players[el];
      // Fire never comes to rest on ice: its own feet would melt it away.
      const under = Ph.tileAt(c, Math.floor(p.x + p.w / 2), Math.floor(p.y + p.h + 0.05));
      if (el === 'fire' && (under === 'I' || under === 'F')) return null;
      return p.ground ? { x: p.x, y: p.y } : null;
    }

    function follow(s, el) {
      const p = s.players[el], lead = s.players[other(el)];
      // A move under way is finished as tried; stopping halfway could drop into a pool.
      if (plan && (age < plan.hold || !p.ground || Math.abs(p.vx) >= 0.01)) return frameOf(plan, age++);
      plan = null;
      if (!p.ground || Math.hypot(lead.x - p.x, lead.y - p.y) <= GAP) return still();
      // Drop crumbs already reached; aim for the oldest one left.
      while (trail.length > 1 && Math.hypot(trail[0].x - p.x, trail[0].y - p.y) < 0.6) trail.shift();
      const goal = trail[0] || lead;
      const dir = goal.x > p.x + 0.1 ? 1 : goal.x < p.x - 0.1 ? -1 : 0;
      const walk = { ...still(), left: dir < 0, right: dir > 0 }, leap = { ...walk, jump: true };
      const steps = dir ? [{ keys: walk, hold: 12 }] : [], hops = HOPS.map(hold => ({ keys: leap, hold }));
      const from = Math.hypot(goal.x - p.x, goal.y - p.y);
      for (const move of goal.y < p.y - 0.3 ? [...hops, ...steps] : [...steps, ...hops]) {
        const end = attempt(s, el, move);
        if (end && Math.hypot(goal.x - end.x, goal.y - end.y) < from - 0.15) {
          plan = move;
          age = 1;
          return frameOf(move, 0);
        }
      }
      return still();
    }

    return {
      get active() { return active; },
      get mode() { return mode; },
      swap() {
        active = other(active);
        forget();
        return active;
      },
      toggle() {
        mode = mode === 'follow' ? 'hold' : 'follow';
        forget();
        return mode;
      },
      reset: forget,
      // `keys` is what the player holds; returns the inputs for physics.step().
      inputs(s, keys = {}) {
        const el = other(active), lead = s.players[active];
        const last = trail[trail.length - 1];
        if (lead.ground && (!last || Math.hypot(last.x - lead.x, last.y - lead.y) >= CRUMB)) {
          trail.push({ x: lead.x, y: lead.y });
          if (trail.length > KEEP) trail.shift();
        }
        return { [active]: { ...still(), ...keys }, [el]: mode === 'follow' ? follow(s, el) : still() };
      },
    };
  }

  globalThis.FireIcePartner = Object.freeze({ create });
})();
