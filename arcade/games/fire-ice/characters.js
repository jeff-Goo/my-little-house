/* The two heroes and everything that drifts around them. `update` watches the simulation from outside
   (so it works the same solo, on one screen and online), spawns particles and returns sound cues;
   the draw calls work in the 960×544 logical space. No DOM, never touches the simulation. */
(() => {
  'use strict';
  const Ph = globalThis.FireIcePhysics;
  const T = 32, MAX = 250, TAU = Math.PI * 2;
  const ELEMENTS = ['fire', 'ice'];

  function create(options = {}) {
    const rng = options.rng || Math.random;
    const calm = () => !!options.reducedMotion?.();
    const parts = [], prints = [];
    let state = null, seen = null, clock = 0, shake = 0;
    const rigs = {};

    // ------------------------------------------------------------ particles
    function spawn(kind, x, y, vx, vy, life, size, color) {
      if (parts.length >= MAX) parts.shift();
      parts.push({ kind, x, y, vx, vy, life, max: life, size, color });
    }
    function burst(kind, x, y, n, speed, life, size, color, lift = 0) {
      for (let i = 0; i < n; i++) {
        const a = rng() * TAU, v = speed * (0.35 + rng() * 0.65);
        spawn(kind, x, y, Math.cos(a) * v, Math.sin(a) * v - lift, life * (0.6 + rng() * 0.4), size * (0.6 + rng() * 0.6), color);
      }
    }
    const rig = el => ({
      el, x: 0, y: 0, ground: true, squash: 0, blink: 1 + rng() * 3, stride: 0, walked: 0, door: false, idle: 0, printAt: 0,
      tail: el === 'ice' ? Array.from({ length: 6 }, () => ({ x: 0, y: 0, vx: 0, vy: 0 })) : null, fresh: true,
    });

    // ------------------------------------------------------------ watching the room
    function snapshot(s) {
      return {
        tick: s.tick, gems: s.gems.map(g => g.taken), levers: s.levers.map(l => l.on), mirrors: s.mirrors.map(m => m.a),
        plates: s.plates.map(p => p.down), gates: s.gates.map(g => g.open), lifts: s.lifts.map(l => l.y),
        crates: s.crates.map(c => [c.x, c.y]), lit: s.detectors.map(d => d.lit), iceKey: s.iceKey,
        tiles: s.tiles.map(row => row.join('')), dead: !!s.dead, won: !!s.won,
      };
    }
    function reset(s) {
      state = s;
      seen = s ? snapshot(s) : null;
      parts.length = prints.length = 0;
      shake = 0;
      for (const el of ELEMENTS) rigs[el] = rig(el);
    }

    function hero(s, el, dt, cues) {
      const p = s.players[el], r = rigs[el];
      const x = (p.x + p.w / 2) * T, y = (p.y + p.h) * T;
      const jumped = !r.fresh && Math.hypot(x - r.x, y - r.y) > 2.5 * T;
      if (jumped) {
        cues.push({ name: 'portal', el });
        burst('spark', r.x, r.y - 14, 14, 90, 0.5, 3, '#c98bff');
        burst('spark', x, y - 14, 14, 90, 0.5, 3, '#8fd8ff');
      }
      if (!r.fresh && !jumped) {
        if (r.ground && !p.ground && p.vy < -6) { cues.push({ name: 'jump', el }); r.squash = -0.22; }
        if (!r.ground && p.ground) {
          cues.push({ name: 'land', el });
          r.squash = 0.28;
          for (const d of [-1, 1]) for (let i = 0; i < 4; i++) spawn('dust', x + d * 6, y - 2, d * (20 + rng() * 45), -rng() * 18, 0.35 + rng() * 0.2, 3 + rng() * 3, '#d8cdb8');
        }
        if (p.ground && Math.abs(x - r.x) > 0.3) {
          r.walked += Math.abs(x - r.x);
          r.stride += Math.abs(x - r.x) * 0.22;
          if (r.walked > 24) {
            r.walked = 0;
            cues.push({ name: 'step', el });
            if (el === 'fire') { prints.push({ x, y: y - 1, life: 2.4 }); if (prints.length > 40) prints.shift(); }
          }
        }
      }
      r.x = x; r.y = y; r.ground = p.ground; r.fresh = false;
      r.squash *= Math.exp(-dt * 11);
      r.blink -= dt;
      if (r.blink < -0.12) r.blink = 1.8 + rng() * 3.2;
      r.idle = p.ground && Math.abs(p.vx) < 0.05 ? r.idle + dt : 0;
      const door = Ph.inDoor(s, el);
      if (door && !r.door) { cues.push({ name: 'door', el }); burst('spark', x, y - 24, 12, 60, 0.8, 3, el === 'fire' ? '#ffc266' : '#bdf3ff', 30); }
      r.door = door;
      if (el === 'fire') {
        if (rng() < dt * 9) spawn('ember', x + (rng() - 0.5) * 14, y - 26, (rng() - 0.5) * 14 - p.vx * 5, -30 - rng() * 35, 0.7, 2 + rng() * 2, '#ffb347');
      } else {
        if (rng() < dt * 6) spawn('mist', x + (rng() - 0.5) * 22, y - 6 - rng() * 20, -p.vx * 4, -6 - rng() * 8, 0.9, 1.5 + rng() * 2, '#cdf6ff');
        const anchor = { x: x - p.face * 8, y: y - p.h * T + 7 };
        let lead = anchor;
        r.tail.forEach((n, i) => {
          if (jumped || (!n.x && !n.y)) { n.x = lead.x; n.y = lead.y; n.vx = n.vy = 0; }
          const k = 260 - i * 22, h = Math.min(dt, 1 / 40);
          n.vx += ((lead.x - p.face * 3.2 - n.x) * k - n.vx * 17) * h;
          n.vy += ((lead.y + 2.6 - n.y) * k - n.vy * 17) * h;
          n.x += n.vx * h; n.y += n.vy * h;
          const d = Math.hypot(n.x - lead.x, n.y - lead.y);
          if (d > 7) { n.x = lead.x + (n.x - lead.x) * 7 / d; n.y = lead.y + (n.y - lead.y) * 7 / d; }
          lead = n;
        });
      }
    }

    function watch(s, cues) {
      const was = seen, now = snapshot(s);
      seen = now;
      s.gems.forEach((g, i) => {
        if (now.gems[i] && !was.gems[i]) { cues.push({ name: 'gem', el: g.el }); burst('spark', (g.x + 0.5) * T, (g.y + 0.5) * T, 16, 100, 0.6, 3, g.el === 'fire' ? '#ffd27a' : '#b8f1ff'); }
      });
      if (now.levers.some((v, i) => v !== was.levers[i])) cues.push({ name: 'lever' });
      s.mirrors.forEach((m, i) => { if (now.mirrors[i] !== was.mirrors[i]) { cues.push({ name: 'mirror' }); burst('spark', (m.x + 0.5) * T, (m.y + 0.5) * T, 6, 50, 0.35, 2, '#fff'); } });
      s.plates.forEach((p, i) => { if (now.plates[i] !== was.plates[i]) cues.push({ name: now.plates[i] ? 'plate' : 'plate-up' }); });
      s.gates.forEach((g, i) => {
        const a = was.gates[i], b = now.gates[i];
        if ((a === 0 && b > 0) || (a === 1 && b < 1)) {
          cues.push({ name: 'gate' });
          shake = Math.max(shake, 0.12);
          burst('dust', (g.x + 0.5) * T, (g.y + g.h) * T, 10, 40, 0.6, 4, '#c9bfa8');
        }
      });
      s.detectors.forEach((d, i) => { if (now.lit[i] && !was.lit[i]) { cues.push({ name: 'lock' }); burst('spark', (d.x + 0.5) * T, (d.y + 0.5) * T, 18, 80, 0.7, 3, '#fff3a8'); } });
      let scraping = false;
      s.crates.forEach((c, i) => {
        const moved = Math.abs(c.x - was.crates[i][0]);
        if (moved > 0.005 && moved < 1 && Math.abs(c.vy) < 0.5) {
          scraping = true;
          if (rng() < 0.4) spawn('dust', (c.x + rng()) * T, (c.y + 1) * T - 2, (rng() - 0.5) * 30, -10, 0.3, 3, '#cbb999');
        }
      });
      if (scraping) cues.push({ name: 'scrape' });
      if (now.iceKey !== was.iceKey) {
        let froze = 0, melted = 0;
        for (let y = 0; y < Ph.H; y++) for (let x = 0; x < Ph.W; x++) {
          const a = was.tiles[y][x], b = now.tiles[y][x];
          if (a === b) continue;
          if (b === 'F' || b === 'I') { froze++; burst('spark', (x + 0.5) * T, y * T + 5, 6, 45, 0.5, 2, '#dff9ff'); }
          else { melted++; burst('drop', (x + 0.5) * T, y * T + 8, 7, 55, 0.6, 2.5, '#9fdcff'); }
        }
        if (froze) cues.push({ name: 'freeze' });
        if (melted) cues.push({ name: 'melt' });
      }
      if (now.dead && !was.dead) {
        const { el, why } = s.dead, p = s.players[el], x = (p.x + p.w / 2) * T, y = (p.y + p.h / 2) * T;
        cues.push({ name: 'die', el, why });
        shake = 0.4;
        burst('dust', x, y, 24, 110, 0.9, 6, why === 'goo' ? '#9bdc4a' : '#e8eef2', 30);
      }
      if (now.won && !was.won) {
        cues.push({ name: 'clear' });
        for (const el of ELEMENTS) burst('spark', rigs[el].x, rigs[el].y - 24, 36, 170, 1.4, 3.5, el === 'fire' ? '#ffcf6b' : '#a9ecff', 60);
      }
      return { lift: now.lifts.some((y, i) => Math.abs(y - was.lifts[i]) > 0.001), fan: s.fans.some(f => f.active) };
    }

    function update(s, dt) {
      const cues = [];
      if (s !== state || s.tick < seen.tick) reset(s);
      clock += dt;
      const loops = watch(s, cues);
      for (const el of ELEMENTS) hero(s, el, dt, cues);
      const a = rigs.fire, b = rigs.ice;
      if (!s.dead && Math.hypot(a.x - b.x, a.y - b.y) < 34 && rng() < dt * 16)
        spawn('steam', (a.x + b.x) / 2 + (rng() - 0.5) * 10, (a.y + b.y) / 2 - 16, (rng() - 0.5) * 14, -26 - rng() * 18, 1.1, 4 + rng() * 3, '#f2f6f8');
      for (let i = parts.length - 1; i >= 0; i--) {
        const q = parts[i];
        q.life -= dt;
        if (q.life <= 0) { parts.splice(i, 1); continue; }
        q.vy += (q.kind === 'drop' ? 260 : q.kind === 'spark' ? 120 : q.kind === 'ember' ? -12 : q.kind === 'dust' ? 40 : -4) * dt;
        q.x += q.vx * dt; q.y += q.vy * dt;
        q.vx *= 1 - dt * 1.6;
      }
      for (let i = prints.length - 1; i >= 0; i--) if ((prints[i].life -= dt) <= 0) prints.splice(i, 1);
      shake = Math.max(0, shake - dt);
      return { cues, loops };
    }

    // ------------------------------------------------------------ drawing
    const dot = (ctx, x, y, rx, ry, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); ctx.fill(); };

    function eyes(ctx, r, p, partner, happy, iris) {
      // Idle characters look at their partner.
      let lx = p.face * 1.4, ly = 0;
      if (r.idle > 0.6 && partner) {
        const dx = partner.x - r.x, dy = partner.y - r.y, d = Math.hypot(dx, dy) || 1;
        lx = dx / d * 1.8; ly = dy / d * 1.6;
      }
      for (const side of [-1, 1]) {
        const x = side * 4.6 + p.face * 1.5, y = -17;
        if (happy || r.blink < 0) {
          ctx.strokeStyle = iris; ctx.lineWidth = 1.8; ctx.beginPath();
          if (happy) ctx.arc(x, y + 1, 2.8, Math.PI * 1.1, Math.PI * 1.9);
          else { ctx.moveTo(x - 2.6, y); ctx.lineTo(x + 2.6, y); }
          ctx.stroke();
          continue;
        }
        dot(ctx, x, y, 3.3, 3.8, '#fffdf4');
        dot(ctx, x + lx, y + ly, 1.9, 2.3, iris);
        dot(ctx, x + lx - 0.6, y + ly - 0.9, 0.7, 0.7, '#fff');
      }
    }

    // One hero, feet at its position. `plain` leaves out trails (used for reflections).
    function drawFigure(ctx, s, el, plain = false) {
      const p = s.players[el], r = rigs[el];
      if (!r) return;
      const x = (p.x + p.w / 2) * T, y = (p.y + p.h) * T, t = clock;
      const happy = r.door || s.won, dead = s.dead?.el === el;
      const cheer = happy && !calm() ? Math.abs(Math.sin(t * 8 + (el === 'ice' ? 1.3 : 0))) * (s.won ? 9 : 4) : 0;
      const stretch = r.squash < 0 ? -r.squash : p.ground ? 0 : Math.min(0.16, Math.abs(p.vy) * 0.012);
      const squash = Math.max(0, r.squash);
      const breathe = p.ground ? Math.sin(t * 3 + (el === 'ice' ? 2 : 0)) * 0.018 : 0;
      ctx.save();
      if (el === 'ice' && !plain && !dead) {
        // The water ponytail: a chain of shrinking drops on springs.
        for (let i = r.tail.length - 1; i >= 0; i--) {
          const n = r.tail[i], size = 6.4 - i * 0.8;
          dot(ctx, n.x, n.y - cheer, size, size, i % 2 ? '#5cc8f0' : '#7fdcfb');
          dot(ctx, n.x - size * 0.3, n.y - cheer - size * 0.35, size * 0.3, size * 0.25, '#e9fcff');
        }
      }
      ctx.translate(x, y - cheer);
      const sx = 1 + squash - stretch * 0.6 - breathe, sy = 1 - squash * 0.8 + stretch + breathe;
      ctx.scale(dead ? 1.3 : sx, dead ? 0.35 : sy);
      // Feet and arms.
      const step = p.ground && Math.abs(p.vx) > 0.2 ? Math.sin(r.stride) * 4 : 0;
      const limb = el === 'fire' ? '#d9461f' : '#2f8fc4';
      dot(ctx, -5 + step, -2, 4.2, 2.8, limb);
      dot(ctx, 5 - step, -2, 4.2, 2.8, limb);
      const armY = happy ? -24 : p.ground ? -10 : -18;
      dot(ctx, -12, armY + step * 0.4, 2.8, 3.4, limb);
      dot(ctx, 12, armY - step * 0.4, 2.8, 3.4, limb);
      if (el === 'fire') {
        // Five tongues of flame that trail behind the way it moves.
        const trail = Math.max(-9, Math.min(9, -p.vx * 1.5)), lift = Math.max(-5, Math.min(8, p.vy * 0.6));
        const tongues = [[-9, 9, '#e8481c'], [9, 9, '#e8481c'], [-5, 15, '#ff7a26'], [5, 14, '#ff7a26'], [0, 19, '#ffa22e']];
        tongues.forEach(([base, high, color], i) => {
          const flick = calm() ? 0 : Math.sin(t * 13 + i * 2.1) * 2.2;
          const tipX = base * 1.15 + trail + flick * 0.7, tipY = -23 - high + lift + flick;
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(base - 5.5, -20);
          ctx.quadraticCurveTo(base - 4 + trail * 0.3, -30 - high * 0.3, tipX, tipY);
          ctx.quadraticCurveTo(base + 6 + trail * 0.2, -28, base + 5.5, -20);
          ctx.fill();
        });
        dot(ctx, 0, -14, 12, 12.5, '#f25a1f');
        dot(ctx, 0, -12.5, 9.6, 10, '#ff8a2a');
        dot(ctx, p.face * 1.5, -9, 6.5, 6, '#ffc24a');
        eyes(ctx, r, p, rigs.ice, happy, '#5a1a0c');
      } else {
        // A droplet of a body with a frosted rim.
        ctx.fillStyle = '#48b8ea';
        ctx.beginPath();
        ctx.moveTo(p.face * -2, -32);
        ctx.quadraticCurveTo(12.5, -24, 12, -13);
        ctx.quadraticCurveTo(11.5, -1, 0, -1.5);
        ctx.quadraticCurveTo(-11.5, -1, -12, -13);
        ctx.quadraticCurveTo(-12.5, -24, p.face * -2, -32);
        ctx.fill();
        ctx.strokeStyle = '#e4fbffcc'; ctx.lineWidth = 1.8; ctx.stroke();
        dot(ctx, 0, -10.5, 8.4, 8, '#86ddfb');
        dot(ctx, -5.5, -22, 2.6, 4, '#eafdffbb');
        for (let i = 0; i < 5; i++) dot(ctx, -9 + i * 4.5, -3.5 - (i % 2) * 2, 1, 1, '#f4feff');
        eyes(ctx, r, p, rigs.fire, happy, '#0d3b66');
      }
      // A small mouth.
      ctx.strokeStyle = el === 'fire' ? '#7a250f' : '#0d4a70';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (dead) ctx.arc(p.face, -7, 2.4, Math.PI * 1.15, Math.PI * 1.85);
      else ctx.arc(p.face * 1.5, -11.5, happy ? 3.8 : 2.2, Math.PI * 0.15, Math.PI * 0.85);
      ctx.stroke();
      ctx.restore();
    }

    function drawDecals(ctx) {
      for (const f of prints) {
        ctx.globalAlpha = Math.min(1, f.life) * 0.7;
        dot(ctx, f.x, f.y, 4.5, 1.8, '#ff9a3c');
      }
      ctx.globalAlpha = 1;
    }
    function drawParticles(ctx) {
      for (const q of parts) {
        const k = q.life / q.max;
        ctx.globalAlpha = q.kind === 'steam' ? k * 0.45 : q.kind === 'mist' ? k * 0.6 : q.kind === 'dust' ? k * 0.55 : k;
        const size = q.kind === 'steam' ? q.size * (2 - k) : q.size * (0.4 + k * 0.6);
        ctx.fillStyle = q.color;
        ctx.beginPath();
        ctx.arc(q.x, q.y, size, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    reset(null);
    return Object.freeze({
      MAX, reset, update, drawFigure, drawDecals, drawParticles,
      count: () => parts.length,
      spawn,
      offset: () => (calm() || !shake ? [0, 0] : [Math.sin(clock * 71) * shake * 9, Math.cos(clock * 93) * shake * 7]),
    });
  }

  globalThis.FireIceCharacters = Object.freeze({ create, MAX });
})();
