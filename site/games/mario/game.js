// Game rules and levels. No DOM access, so it also runs under Node for testing.
'use strict';

const TILE = 16, ROWS = 15, VIEW_W = 400;
const SOLID = new Set(['#', 'X', 'B', '?', 'M', 'S', 'U', '[', ']', '{', '}']);
const REWIND_FRAMES = 360;           // 6 seconds of history / energy
const FPS = 60;

// ---------------------------------------------------------------- levels

function builder(width) {
  const map = Array.from({ length: ROWS }, () => Array(width).fill(' '));
  const spawns = [];
  const put = (x, y, ch) => { map[y][x] = ch; };
  const b = {
    map, spawns, width, put,
    row(x, y, str) { [...str].forEach((c, i) => { if (c !== '.') put(x + i, y, c); }); },
    ground(from, to, top = 13) {
      for (let x = from; x <= to; x++) for (let y = top; y < ROWS; y++) put(x, y, '#');
    },
    coins(x, y, n) { for (let i = 0; i < n; i++) put(x + i, y, 'o'); },
    pipe(x, h) {
      for (let y = 13 - h; y < 13; y++) {
        put(x, y, y === 13 - h ? '[' : '{');
        put(x + 1, y, y === 13 - h ? ']' : '}');
      }
    },
    stairs(x, h, dir = 1) {
      for (let i = 0; i < h; i++) {
        const height = dir > 0 ? i + 1 : h - i;
        for (let y = 13 - height; y < 13; y++) put(x + i, y, 'X');
      }
    },
    goomba(x, y = 12) { spawns.push({ type: 'goomba', x, y }); },
    koopa(x, y = 12) { spawns.push({ type: 'koopa', x, y }); },
    lift(x, y, range, axis = 'x', speed = 1) {
      spawns.push({ type: 'lift', x, y, range, axis, speed });
    },
    flag(x) { for (let y = 3; y < 13; y++) put(x, y, 'F'); b.flagX = x; },
  };
  return b;
}

function level1() {
  const b = builder(150);
  b.ground(0, 33); b.ground(37, 70); b.ground(74, 149);
  b.row(10, 9, '?'); b.row(15, 9, 'BMB?B'); b.row(17, 5, '?');
  b.goomba(18); b.goomba(25);
  b.pipe(28, 2); b.coins(34, 8, 3);
  b.row(41, 9, 'BBBB'); b.coins(41, 8, 4); b.koopa(48); b.pipe(53, 3);
  b.goomba(59); b.goomba(61); b.row(62, 9, '?S?');
  b.coins(71, 7, 3);
  b.row(78, 9, 'BB?BB'); b.row(80, 5, 'BBBBBB'); b.coins(80, 4, 6);
  b.goomba(84); b.goomba(86); b.koopa(94);
  b.pipe(100, 2); b.goomba(105); b.pipe(110, 3);
  b.row(116, 9, '??M??');
  b.stairs(126, 6); b.flag(141);
  return b;
}

function level2() {
  const b = builder(150);
  for (let x = 0; x < 150; x++) b.put(x, 0, 'X');
  b.ground(0, 24); b.ground(29, 45); b.ground(62, 80); b.ground(96, 149);
  b.row(8, 9, '?M?'); b.goomba(15); b.goomba(18);
  b.stairs(20, 3); b.coins(25, 7, 4);
  b.koopa(36); b.row(33, 9, 'BBBBB'); b.coins(33, 8, 5); b.goomba(42);
  b.lift(47, 11, 8, 'x', 1); b.coins(49, 8, 8); b.lift(58, 11, 3, 'y', 0.6);
  b.row(66, 9, 'B?B?B'); b.goomba(70); b.goomba(72); b.goomba(74);
  b.row(70, 5, 'S');
  b.lift(82, 11, 4, 'x', 1); b.lift(90, 10, 4, 'x', 1.2); b.coins(84, 7, 10);
  b.pipe(102, 2); b.koopa(108); b.pipe(114, 3); b.row(119, 9, '?M?');
  b.goomba(122); b.goomba(124); b.stairs(130, 5); b.flag(143);
  return b;
}

function level3() {
  const b = builder(160);
  b.ground(0, 14); b.ground(152, 159);
  b.row(8, 9, 'M');
  const isle = (x, w, y) => { for (let i = 0; i < w; i++) b.put(x + i, y, 'X'); };
  isle(18, 5, 12); b.goomba(21, 11);
  isle(26, 4, 10); b.coins(26, 8, 4);
  isle(33, 6, 11); b.koopa(37, 10);
  b.lift(41, 11, 6, 'x', 1);
  isle(51, 8, 11); b.row(53, 7, '?S?'); b.goomba(57, 10);
  isle(62, 3, 9); isle(68, 3, 10); isle(74, 3, 11); b.coins(68, 7, 3);
  isle(80, 12, 12); b.goomba(85, 11); b.goomba(88, 11); b.row(83, 8, 'B?M?B');
  b.lift(94, 11, 3, 'y', 0.7); b.lift(100, 9, 6, 'x', 1.2);
  isle(110, 6, 10); b.koopa(114, 9); b.coins(110, 7, 6);
  isle(119, 4, 11); isle(126, 4, 11); isle(133, 5, 12); b.goomba(136, 11);
  isle(141, 3, 10); isle(147, 3, 11);
  b.flag(155);
  return b;
}

const LEVELS = [
  { name: 'Flax Wharf', theme: 'day', make: level1 },
  { name: 'Dye Vault', theme: 'cave', make: level2 },
  { name: 'Kite Loft', theme: 'dusk', make: level3 },
];

// ---------------------------------------------------------------- state

function loadLevel(g, index) {
  const b = LEVELS[index].make();
  g.level = index;
  g.map = b.map;
  g.width = b.width;
  g.flagX = b.flagX;
  g.ents = b.spawns.map(spawnEntity);
  g.p = {
    x: 3 * TILE, y: 13 * TILE - 14, w: 12, h: 14, vx: 0, vy: 0,
    big: false, onGround: false, coyote: 7, buffer: 0, jumpHeld: false,
    face: 1, inv: 0, star: 0, anim: 0, ride: -1, land: 0,
  };
  g.camX = 0;
  g.time = 300 * FPS;
  g.state = 'play';               // play | dead | clear | over | won
  g.stateTimer = 0;
  g.history = [];
  g.changes = [];                 // tile edits made during the current frame
  g.popups = [];
  g.events = [];
}

function createGame(level = 0) {
  const g = { score: 0, coins: 0, lives: 3, energy: REWIND_FRAMES, rewinding: false, tick: 0 };
  loadLevel(g, level);
  return g;
}

function spawnEntity(s) {
  const x = s.x * TILE, y = s.y * TILE;
  if (s.type === 'lift') {
    return { type: 'lift', x, y, w: 48, h: 6, x0: x, y0: y, range: s.range * TILE,
             axis: s.axis, speed: s.speed, dir: 1, dx: 0, dy: 0, alive: true };
  }
  const h = s.type === 'koopa' ? 20 : 14;
  return { type: s.type, x: x + 1, y: y + TILE - h, w: 14, h, vx: -0.5, vy: 0,
           alive: true, awake: false, squash: 0, shell: false, kick: 0 };
}

// ---------------------------------------------------------------- physics

function tileAt(g, tx, ty) {
  if (tx < 0 || tx >= g.width) return 'X';
  if (ty < 0 || ty >= ROWS) return ' ';
  return g.map[ty][tx];
}

function setTile(g, tx, ty, ch) {
  g.changes.push([tx, ty, g.map[ty][tx]]);
  g.map[ty][tx] = ch;
}

const overlap = (a, b) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

// Move one axis at a time and stop at solid tiles.
function moveX(g, e) {
  e.x += e.vx;
  const top = Math.floor(e.y / TILE), bot = Math.floor((e.y + e.h - 0.01) / TILE);
  const tx = Math.floor((e.vx > 0 ? e.x + e.w - 0.01 : e.x) / TILE);
  for (let ty = top; ty <= bot; ty++) {
    if (SOLID.has(tileAt(g, tx, ty))) {
      e.x = e.vx > 0 ? tx * TILE - e.w : (tx + 1) * TILE;
      return true;
    }
  }
  return false;
}

function moveY(g, e, onBump) {
  e.y += e.vy;
  e.onGround = false;
  const l = Math.floor(e.x / TILE), r = Math.floor((e.x + e.w - 0.01) / TILE);
  const ty = Math.floor((e.vy > 0 ? e.y + e.h - 0.01 : e.y) / TILE);
  const hits = [];
  for (let tx = l; tx <= r; tx++) if (SOLID.has(tileAt(g, tx, ty))) hits.push(tx);
  if (!hits.length) return;
  if (e.vy > 0) { e.y = ty * TILE - e.h; e.onGround = true; }
  else {
    e.y = (ty + 1) * TILE;
    if (onBump) {
      const mid = e.x + e.w / 2;
      hits.sort((a, b) => Math.abs(a * TILE + 8 - mid) - Math.abs(b * TILE + 8 - mid));
      onBump(hits[0], ty);
    }
  }
  e.vy = 0;
}

function popup(g, x, y, text) { g.popups.push({ x, y, text, life: 40 }); }

function addCoin(g, x, y) {
  g.coins++;
  g.score += 200;
  g.energy = Math.min(REWIND_FRAMES, g.energy + 20);
  if (g.coins % 50 === 0) { g.lives++; popup(g, x, y, '+1 LIFE'); g.events.push('power'); }
  g.events.push('coin');
}

function grow(g) {
  const p = g.p;
  if (!p.big) { p.big = true; p.y -= 12; p.h = 26; }
}

function bump(g, tx, ty) {
  const t = tileAt(g, tx, ty), x = tx * TILE, y = ty * TILE;
  // Anything standing on the bumped block gets knocked out.
  for (const e of g.ents) {
    if (e.alive && e.type !== 'lift' && Math.abs(e.y + e.h - y) < 2 &&
        e.x < x + TILE && e.x + e.w > x) { e.alive = false; g.score += 100; popup(g, x, y - 16, '100'); }
  }
  if (t === '?') { setTile(g, tx, ty, 'U'); addCoin(g, x, y); popup(g, x, y - 8, '+EYELET'); }
  else if (t === 'M') {
    setTile(g, tx, ty, 'U'); grow(g); g.score += 1000;
    popup(g, x, y - 8, 'POWER UP!'); g.events.push('power');
  } else if (t === 'S') {
    setTile(g, tx, ty, 'U'); g.p.star = 8 * FPS;
    popup(g, x, y - 8, 'SURGE!'); g.events.push('power');
  } else if (t === 'B' && g.p.big) { setTile(g, tx, ty, ' '); g.score += 50; g.events.push('break'); }
  else g.events.push('bump');
}

function die(g) {
  g.state = 'dead';
  g.stateTimer = 0;
  g.events.push('die');
}

function hurt(g) {
  const p = g.p;
  if (p.inv > 0 || p.star > 0) return;
  if (p.big) { p.big = false; p.h = 14; p.y += 12; p.inv = 90; g.events.push('hurt'); }
  else die(g);
}

function stepPlayer(g, input) {
  const p = g.p;
  const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const max = input.run ? 3.3 : 2.2;
  if (dir) {
    p.face = dir;
    const target = dir * max;
    const accel = p.vx * dir < 0
      ? (p.onGround ? 0.70 : 0.48)
      : (p.onGround ? 0.40 : 0.24);
    const d = target - p.vx;
    p.vx += Math.sign(d) * Math.min(accel, Math.abs(d));
  } else {
    const brake = p.onGround ? 0.50 : 0.10;
    p.vx = Math.abs(p.vx) <= brake ? 0 : p.vx - Math.sign(p.vx) * brake;
  }

  // Coyote time and jump buffering make the jump forgiving.
  // Eligibility is tested before either counter decrements.
  if (p.onGround) p.coyote = 7;
  if (input.jump && !p.jumpHeld) p.buffer = 8;
  p.jumpHeld = !!input.jump;
  if (p.buffer > 0 && p.coyote > 0) {
    p.vy = -7.2;
    p.buffer = p.coyote = 0;
    p.ride = -1;
    g.events.push('jump');
  }
  if (!p.onGround) p.coyote = Math.max(0, p.coyote - 1);
  p.buffer = Math.max(0, p.buffer - 1);

  if (!input.jump && p.vy < 0) p.vy = Math.max(p.vy, -4.4);
  p.vy = Math.min(7.5, p.vy + (p.vy < 0 ? 0.32 : 0.48));

  if (p.ride >= 0) { const l = g.ents[p.ride]; p.x += l.dx; p.y = l.y - p.h; }
  if (moveX(g, p)) p.vx = 0;
  if (p.x < g.camX) { p.x = g.camX; p.vx = 0; }
  const wasGround = p.onGround;
  const fallSpeed = p.vy;
  const prevBottom = p.y + p.h;
  moveY(g, p, (tx, ty) => bump(g, tx, ty));

  p.ride = -1;
  g.ents.forEach((l, i) => {
    if (l.type !== 'lift' || p.vy < 0) return;
    if (p.x + p.w > l.x && p.x < l.x + l.w &&
        p.y + p.h >= l.y && prevBottom <= l.y + Math.abs(l.dy) + 2) {
      p.y = l.y - p.h; p.vy = 0; p.onGround = true; p.ride = i;
    }
  });

  if (p.onGround && !wasGround && fallSpeed > 2) p.land = 8;
  if (p.land > 0) p.land--;

  p.anim += Math.abs(p.vx);
  if (p.inv) p.inv--;
  if (p.star) p.star--;

  // Coins and the flag are non-solid tiles the player overlaps.
  for (let ty = Math.floor(p.y / TILE); ty <= Math.floor((p.y + p.h - 1) / TILE); ty++) {
    for (let tx = Math.floor(p.x / TILE); tx <= Math.floor((p.x + p.w - 1) / TILE); tx++) {
      const t = tileAt(g, tx, ty);
      if (t === 'o') { setTile(g, tx, ty, ' '); addCoin(g, tx * TILE, ty * TILE); }
    }
  }
  if (p.x + p.w > g.flagX * TILE + 6) {
    g.state = 'clear';
    g.stateTimer = 0;
    g.score += Math.ceil(g.time / FPS) * 10;
    g.events.push('clear');
  }
  if (p.y > ROWS * TILE) die(g);
}

function stepLift(l) {
  const ox = l.x, oy = l.y;
  if (l.axis === 'x') {
    l.x += l.speed * l.dir;
    if (l.x >= l.x0 + l.range) l.dir = -1; else if (l.x <= l.x0) l.dir = 1;
  } else {
    l.y -= l.speed * l.dir;
    if (l.y <= l.y0 - l.range * 2) l.dir = -1; else if (l.y >= l.y0) l.dir = 1;
  }
  l.dx = l.x - ox;
  l.dy = l.y - oy;
}

function stepEnemy(g, e) {
  if (!e.awake) {
    if (e.x > g.camX + VIEW_W + 16) return;
    e.awake = true;
  }
  if (e.squash) { if (--e.squash === 0) e.alive = false; return; }
  if (e.kick) e.kick--;
  e.vy = Math.min(7, e.vy + 0.35);
  const dir = Math.sign(e.vx);
  if (moveX(g, e)) e.vx = -e.vx;
  moveY(g, e);
  // Walking koopas turn around at ledges; goombas and shells fall off.
  if (e.type === 'koopa' && !e.shell && e.onGround && dir) {
    const ahead = Math.floor((dir > 0 ? e.x + e.w : e.x) / TILE);
    if (!SOLID.has(tileAt(g, ahead, Math.floor((e.y + e.h + 1) / TILE)))) e.vx = -e.vx;
  }
  if (e.y > ROWS * TILE) e.alive = false;

  // A sliding shell takes out everything it hits.
  if (e.shell && e.vx) {
    for (const o of g.ents) {
      if (o !== e && o.alive && o.type !== 'lift' && !o.squash && overlap(e, o)) {
        o.alive = false; g.score += 200; popup(g, o.x, o.y, '200'); g.events.push('stomp');
      }
    }
  }
}

function touchEnemy(g, e) {
  const p = g.p;
  if (!e.alive || e.squash || !overlap(p, e)) return;
  if (p.star) { e.alive = false; g.score += 200; popup(g, e.x, e.y, '200'); g.events.push('stomp'); return; }
  const stomp = p.vy > 0 && p.y + p.h - e.y < 10;
  if (e.shell && !e.vx) {                        // kick a resting shell
    e.vx = p.x + p.w / 2 < e.x + e.w / 2 ? 4 : -4;
    e.kick = 12;
    if (stomp) p.vy = -4.5;
    g.events.push('stomp');
  } else if (stomp) {
    p.vy = p.jumpHeld ? -6.2 : -4.2;
    g.score += 100; popup(g, e.x, e.y, '100'); g.events.push('stomp');
    if (e.type === 'goomba') { e.squash = 30; }
    else {
      if (!e.shell) { e.shell = true; e.y += e.h - 14; e.h = 14; }
      e.vx = 0;
    }
  } else if (!e.kick) hurt(g);
}

// ---------------------------------------------------------------- rewind

function snapshot(g) {
  return {
    p: { ...g.p }, ents: g.ents.map(e => ({ ...e })), camX: g.camX, time: g.time,
    score: g.score, coins: g.coins, lives: g.lives, changes: g.changes,
  };
}

function rewindOne(g) {
  const s = g.history.pop();
  if (!s) return false;
  for (let i = s.changes.length - 1; i >= 0; i--) {
    const [tx, ty, ch] = s.changes[i];
    g.map[ty][tx] = ch;
  }
  Object.assign(g, { p: s.p, ents: s.ents, camX: s.camX, time: s.time,
                     score: s.score, coins: s.coins, lives: s.lives });
  g.popups = [];
  g.state = 'play';
  return true;
}

// ---------------------------------------------------------------- main step

function step(g, input) {
  g.events = [];
  g.tick++;
  g.rewinding = false;

  if (input.rewind && (g.state === 'play' || g.state === 'dead') && g.energy > 0) {
    if (rewindOne(g)) { g.energy--; g.rewinding = true; return; }
  }

  if (g.state === 'clear') {
    if (++g.stateTimer > 150) {
      if (g.level + 1 < LEVELS.length) {
        const big = g.p.big;
        loadLevel(g, g.level + 1);
        if (big) grow(g);
        g.energy = REWIND_FRAMES;
      } else g.state = 'won';
    }
    return;
  }
  if (g.state === 'dead') {
    // Wait long enough for the player to choose to rewind instead.
    const canRewind = g.energy > 0 && g.history.length > 0;
    if (++g.stateTimer > (canRewind ? 240 : 90)) {
      if (--g.lives <= 0) g.state = 'over';
      else { loadLevel(g, g.level); g.energy = REWIND_FRAMES; }
    }
    return;
  }
  if (g.state !== 'play') return;

  g.changes = [];
  const before = snapshot(g);

  for (const e of g.ents) if (e.type === 'lift') stepLift(e);
  stepPlayer(g, input);
  if (g.state === 'play' || g.state === 'clear') {
    for (const e of g.ents) if (e.type !== 'lift' && e.alive) stepEnemy(g, e);
    for (const e of g.ents) if (e.type !== 'lift' && g.state === 'play') touchEnemy(g, e);
  }

  g.history.push(before);
  if (g.history.length > REWIND_FRAMES) g.history.shift();

  g.camX = Math.max(g.camX, Math.min(g.p.x - VIEW_W * 0.42, g.width * TILE - VIEW_W));
  for (const q of g.popups) { q.y -= 0.5; q.life--; }
  g.popups = g.popups.filter(q => q.life > 0);
  if (g.state === 'play' && --g.time <= 0) die(g);
}

if (typeof module !== 'undefined') {
  module.exports = { TILE, ROWS, VIEW_W, LEVELS, REWIND_FRAMES, createGame, loadLevel, step, tileAt };
}
