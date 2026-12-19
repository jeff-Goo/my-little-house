// Drawing, sound and keyboard input. All art is drawn in code.
'use strict';

const canvas = document.getElementById('screen');
const ctx = canvas.getContext('2d');
ctx.imageSmoothingEnabled = false;
const VIEW_H = ROWS * TILE;

// ---------------------------------------------------------------- sprites

const PALETTE = {
  r: '#e52521', b: '#2447c9', s: '#ffc796', h: '#6b3a12', y: '#ffd23f',
  k: '#16121c', w: '#ffffff', g: '#2fae3e', G: '#17702a', n: '#a4541c', t: '#f3c98b',
};

function sprite(rows) {
  const c = document.createElement('canvas');
  c.width = rows[0].length; c.height = rows.length;
  const x = c.getContext('2d');
  rows.forEach((row, j) => [...row].forEach((ch, i) => {
    if (PALETTE[ch]) { x.fillStyle = PALETTE[ch]; x.fillRect(i, j, 1, 1); }
  }));
  return c;
}

const HEAD = [
  '....rrrrr.....',
  '...rrrrrrrrr..',
  '...hhhsshs....',
  '..hshssshsss..',
  '..hshhssshsss.',
  '..hhsssshhhh..',
  '....sssssss...',
];
const SMALL = [
  [...HEAD, '...rrbrrr.....', '..rrrbrrbrrr..', '.rrrrbbbbrrrr.', '.ssrbybbybrss.',
   '.sssbbbbbbsss.', '...bbb..bbb...', '..hhh....hhh..'],
  [...HEAD, '...rrbrrr.....', '..rrrrbbrrr...', '..rrrbbybb....', '..rrssbbbb....',
   '...bssbbbb....', '....hhhbbb....', '.......hhhh...'],
].map(sprite);
const BIG_BODY = ['...rrbrrbrr...', '..rrrbrrbrrr..', '.rrrrbrrbrrrr.', '.rrrrbbbbrrrr.',
  '.ssrbybbybrss.', '.sssbbbbbbsss.', '.ssbbbbbbbbss.', '...bbbbbbbb...'];
const BIG = [
  [...HEAD, ...BIG_BODY, '...bbbbbbbb...', '...bbb..bbb...', '..bbb....bbb..',
   '..bbb....bbb..', '..hhh....hhh..', '.hhhh....hhhh.'],
  [...HEAD, ...BIG_BODY, '...bbbbbbbb...', '....bbbbbb....', '....bbbbbb....',
   '....bbbbb.....', '....hhhhh.....', '....hhhhhh....'],
].map(rows => sprite([...rows.slice(0, 7), ...rows.slice(7)]));

const GOOMBA = sprite([
  '.....nnnn.....', '...nnnnnnnn...', '..nnnnnnnnnn..', '.nkknnnnnnkkn.',
  '.nnwkknnkkwnn.', 'nnnwkwnnwkwnnn', 'nnnwwwnnwwwnnn', 'nnnnnnnnnnnnnn',
  '.nnnttttttnnn.', '....tttttt....', '...tttttttt...', '..kkktttkkkk..',
  '.kkkkk..kkkkk.', '..kkk....kkk..',
]);
const KOOPA = sprite([
  '.........ttt..', '........ttttt.', '........twktt.', '........twktt.',
  '........ttttt.', '.........ttt..', '....ggg..tt...', '..ggGgGggtt...',
  '.ggGgggGggt...', '.gGgggggGgt...', 'ggGgggggGggt..', 'gGgGgggGgGgt..',
  'gggggGgGggtt..', 'ggggggGgggt...', '.wwwwwwwwwt...', '..wwwwwwwtt...',
  '....tt..tt....', '....tt..tt....', '...yyy..yyy...', '..yyyy.yyyy...',
]);
const SHELL = sprite([
  '..............', '.....gggg.....', '...ggGggGgg...', '..gGggggggGg..',
  '..GggggggggG..', '.ggGggggggGgg.', '.gggGggggGggg.', '.ggggGGGGgggg.',
  'ggggGggggGgggg', 'gwwwwwwwwwwwwg', '.wwwwwwwwwwww.', '..wwwwwwwwww..',
  '...tt....tt...', '..............',
]);

// ---------------------------------------------------------------- drawing

const THEMES = {
  day:  { sky: ['#5c94fc', '#a8d0ff'], hill: '#3fb34f', top: '#43c04e', dirt: '#b0602a', stone: '#c8894a' },
  cave: { sky: ['#0d0a1f', '#241b46'], hill: '#2c2358', top: '#4a8fb5', dirt: '#2b4f78', stone: '#5a6f9c' },
  dusk: { sky: ['#3b2a6e', '#ff9a6b'], hill: '#7a4a8c', top: '#8fd45a', dirt: '#8a4a3a', stone: '#d9d0e8' },
};

const rect = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };

function text(str, x, y, size = 8, color = '#fff', align = 'left') {
  ctx.font = `bold ${size}px "Courier New", monospace`;
  ctx.textAlign = align;
  ctx.fillStyle = '#000';
  ctx.fillText(str, x + 1, y + 1);
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

function background(g, th) {
  const grad = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  grad.addColorStop(0, th.sky[0]);
  grad.addColorStop(1, th.sky[1]);
  rect(0, 0, VIEW_W, VIEW_H, grad);
  const name = LEVELS[g.level].theme;
  if (name !== 'day') {
    for (let i = 0; i < 40; i++) {
      rect((i * 97 - g.camX * 0.1 + 4000) % VIEW_W, (i * 53) % 130, 1, 1, '#ffffffaa');
    }
  }
  ctx.fillStyle = th.hill;
  for (let i = -1; i < 5; i++) {
    const x = i * 150 - (g.camX * 0.3) % 150;
    ctx.beginPath();
    ctx.ellipse(x + 60, VIEW_H - 24, 80, 55, 0, Math.PI, 0);
    ctx.fill();
  }
  if (name !== 'cave') {
    ctx.fillStyle = '#ffffffcc';
    for (let i = -1; i < 4; i++) {
      const x = i * 180 - (g.camX * 0.15) % 180 + 50, y = 30 + (i & 1) * 24;
      for (const [dx, r] of [[0, 9], [12, 13], [26, 9]]) {
        ctx.beginPath(); ctx.arc(x + dx, y, r, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
}

function drawTile(g, t, x, y, ty, th) {
  switch (t) {
    case '#':
      rect(x, y, 16, 16, th.dirt);
      rect(x + 3, y + 7, 2, 2, '#0003'); rect(x + 11, y + 12, 2, 2, '#0003');
      if (ty === 13) { rect(x, y, 16, 4, th.top); rect(x + 4, y + 4, 3, 2, th.top); }
      break;
    case 'X':
      rect(x, y, 16, 16, th.stone);
      rect(x, y, 16, 2, '#fff5'); rect(x, y + 14, 16, 2, '#0005'); rect(x + 14, y, 2, 16, '#0003');
      break;
    case 'B':
      rect(x, y, 16, 16, '#c4581c');
      for (const yy of [0, 5, 10, 15]) rect(x, y + yy, 16, 1, '#3a1a08');
      for (const [xx, yy] of [[7, 0], [3, 5], [11, 5], [7, 10]]) rect(x + xx, y + yy, 1, 5, '#3a1a08');
      break;
    case '?': case 'M': case 'S':
      rect(x, y, 16, 16, g.tick % 48 < 32 ? '#f7a922' : '#d98a0f');
      rect(x, y, 16, 1, '#ffe9a0'); rect(x, y + 15, 16, 1, '#5a3200');
      text('?', x + 8, y + 12, 12, '#fff', 'center');
      break;
    case 'U':
      rect(x, y, 16, 16, '#7a5a3a'); rect(x + 2, y + 2, 12, 12, '#8d6b48');
      break;
    case '[': case ']': case '{': case '}': {
      const lip = t === '[' || t === ']', left = t === '[' || t === '{';
      const bx = lip ? x : x + (left ? 2 : 0), bw = lip ? 16 : 14;
      rect(bx, y, bw, 16, '#2fae3e');
      if (left) rect(bx + 3, y, 3, 16, '#8ee57f'); else rect(bx + bw - 4, y, 4, 16, '#17702a');
      if (lip) rect(x, y + 14, 16, 2, '#0d4a1a');
      break;
    }
    case 'o': {
      const w = 2 + Math.abs(Math.sin(g.tick * 0.08 + x * 0.1)) * 7;
      rect(x + 8 - w / 2, y + 3, w, 10, '#ffd23f');
      rect(x + 7, y + 5, 2, 6, '#c98a00');
      break;
    }
    case 'F':
      rect(x + 7, y, 2, 16, '#ddd');
      if (ty === 3) {
        rect(x + 5, y - 4, 6, 6, '#ffd23f');
        ctx.fillStyle = '#2fae3e';
        ctx.beginPath(); ctx.moveTo(x + 7, y + 3); ctx.lineTo(x - 12, y + 10); ctx.lineTo(x + 7, y + 17); ctx.fill();
      }
      break;
  }
}

function flip(img, x, y, left) {
  ctx.save();
  ctx.translate(Math.round(x) + (left ? img.width : 0), Math.round(y));
  ctx.scale(left ? -1 : 1, 1);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

function drawPlayer(g) {
  const p = g.p;
  if (p.inv && g.tick % 6 < 3) return;
  const frames = p.big ? BIG : SMALL;
  const frame = !p.onGround || (p.vx && Math.floor(p.anim / 10) % 2) ? 1 : 0;
  if (p.star) ctx.filter = `hue-rotate(${(g.tick * 25) % 360}deg)`;
  flip(frames[frame], p.x - g.camX - 1, p.y + p.h - frames[frame].height, p.face < 0);
  ctx.filter = 'none';
}

function drawEntity(g, e) {
  const x = e.x - g.camX;
  if (!e.alive || x < -64 || x > VIEW_W + 16) return;
  if (e.type === 'lift') {
    rect(x, e.y, e.w, e.h, '#e8b04a'); rect(x, e.y, e.w, 2, '#ffe2a0');
    for (let i = 6; i < e.w; i += 12) rect(x + i, e.y + 3, 2, 2, '#7a4a10');
    return;
  }
  const step = Math.floor(g.tick / 12) % 2 === 0;
  if (e.type === 'goomba') {
    if (e.squash) ctx.drawImage(GOOMBA, Math.round(x), Math.round(e.y + 9), 14, 5);
    else flip(GOOMBA, x, e.y, step);
  } else if (e.shell) flip(SHELL, x, e.y, e.vx !== 0 && step);
  else flip(KOOPA, x, e.y, e.vx < 0);
}

function overlay(title, lines) {
  rect(0, 0, VIEW_W, VIEW_H, '#000a');
  text(title, VIEW_W / 2, 90, 24, '#ffd23f', 'center');
  lines.forEach((l, i) => text(l, VIEW_W / 2, 118 + i * 14, 10, '#fff', 'center'));
}

function draw(g) {
  const th = THEMES[LEVELS[g.level].theme];
  background(g, th);
  const cam = Math.floor(g.camX);
  const first = Math.floor(cam / TILE);
  for (let ty = 0; ty < ROWS; ty++) {
    for (let tx = first; tx <= first + VIEW_W / TILE + 1; tx++) {
      if (tx >= g.width) continue;
      const t = g.map[ty][tx];
      if (t !== ' ') drawTile(g, t, tx * TILE - cam, ty * TILE, ty, th);
    }
  }
  for (const e of g.ents) drawEntity(g, e);
  drawPlayer(g);
  for (const q of g.popups) text(q.text, q.x - g.camX + 8, q.y, 8, '#fff', 'center');

  text(`SCORE ${String(g.score).padStart(6, '0')}`, 8, 11);
  text(`COINS ${g.coins}`, 100, 11);
  text(`${g.level + 1}-${LEVELS[g.level].name}`, 166, 11);
  text(`TIME ${Math.ceil(g.time / 60)}`, 282, 11);
  text(`LIVES ${g.lives}`, 344, 11);
  text('REWIND', 8, 23, 8, '#7fe8ff');
  rect(42, 17, 62, 7, '#0008');
  rect(43, 18, 60 * g.energy / REWIND_FRAMES, 5, '#7fe8ff');

  if (g.rewinding) {
    rect(0, 0, VIEW_W, VIEW_H, '#2a6cff30');
    for (let i = 0; i < 6; i++) rect(0, (g.tick * 7 + i * 41) % VIEW_H, VIEW_W, 1, '#ffffff55');
    text('<< REWINDING', VIEW_W / 2, 60, 14, '#7fe8ff', 'center');
  } else if (g.state === 'dead') {
    rect(0, 0, VIEW_W, VIEW_H, '#6008');
    text('OOPS!', VIEW_W / 2, 100, 24, '#fff', 'center');
    if (g.energy > 0) text('HOLD  R  TO TURN BACK TIME', VIEW_W / 2, 124, 11, '#7fe8ff', 'center');
  } else if (g.state === 'clear') {
    text('COURSE CLEAR!', VIEW_W / 2, 100, 20, '#ffd23f', 'center');
  } else if (g.state === 'over') {
    overlay('GAME OVER', [`score ${g.score}`, 'press ENTER to try again']);
  } else if (g.state === 'won') {
    overlay('YOU WIN!', [`final score ${g.score}`, `coins ${g.coins}`, 'press ENTER to play again']);
  }
}

// ---------------------------------------------------------------- sound

let audio = null, muted = false;

function tone(freq, to, dur, type = 'square', delay = 0) {
  const t = audio.currentTime + delay;
  const o = audio.createOscillator(), v = audio.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(to, t + dur);
  v.gain.setValueAtTime(0.06, t);
  v.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(v).connect(audio.destination);
  o.start(t);
  o.stop(t + dur);
}

const SOUNDS = {
  jump: () => tone(300, 700, 0.15),
  coin: () => { tone(988, 988, 0.08); tone(1319, 1319, 0.25, 'square', 0.07); },
  stomp: () => tone(400, 90, 0.12),
  bump: () => tone(150, 80, 0.1, 'triangle'),
  break: () => tone(200, 40, 0.2, 'sawtooth'),
  power: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, f, 0.1, 'square', i * 0.07)),
  hurt: () => tone(500, 120, 0.4),
  die: () => [494, 440, 392, 262].forEach((f, i) => tone(f, f, 0.18, 'triangle', i * 0.13)),
  clear: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, f, 0.15, 'square', i * 0.12)),
};

// ---------------------------------------------------------------- input & loop

const KEYS = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  Space: 'jump', ArrowUp: 'jump', KeyW: 'jump', KeyZ: 'jump', KeyK: 'jump',
  KeyX: 'run', ShiftLeft: 'run', ShiftRight: 'run', KeyJ: 'run',
  KeyR: 'rewind',
};
const input = {};
// "index.html?level=2" starts on that level (used by the arcade).
const asked = Number(new URLSearchParams(location.search).get('level')) || 1;
const startLevel = Math.min(Math.max(Math.floor(asked), 1), LEVELS.length) - 1;
let game = createGame(startLevel);
let screen = 'title';                  // title | game | pause

// Inside the game room, progress is kept in the saved world (arcade/saves.js).
// What is kept: the level reached, the score and coins on entering it, and lives.
const inRoom = parent !== window;
let saved = null, mark = null, sent = '';

const tell = message => { if (inRoom) parent.postMessage({ game: 'mario', ...message }, '*'); };
let records = {};
addEventListener('message', e => {
  if (e.source !== parent || e.data?.arcade !== 'state' || e.data.game !== 'mario') return;
  records = e.data.data || {};
  const r = records[startLevel + 1];
  const ok = r && [r.level, r.score, r.coins, r.lives].every(Number.isInteger) &&
    r.level >= 0 && r.level < LEVELS.length && r.lives > 0;
  if (ok && screen === 'title') saved = r;
});
tell({ arcade: 'load' });

function resume() {
  game = createGame(saved.level);
  Object.assign(game, { score: saved.score, coins: saved.coins, lives: saved.lives });
}

function keepProgress() {
  const finished = game.state === 'over' || game.state === 'won';
  if (!mark || mark.level !== game.level) mark = { level: game.level, score: game.score, coins: game.coins };
  const record = finished ? null : { ...mark, lives: game.lives };
  const text = JSON.stringify(record);
  if (text === sent) return;
  sent = text;
  records[startLevel + 1] = record;
  tell({ arcade: 'save', data: records });
}

addEventListener('keydown', e => {
  if (KEYS[e.code]) { input[KEYS[e.code]] = true; e.preventDefault(); }
  if (!audio) audio = new AudioContext();
  if (e.repeat) return;
  if (e.code === 'Escape') parent.postMessage('arcade:exit', '*');
  if (e.code === 'KeyM') muted = !muted;
  if (e.code === 'KeyP' && screen !== 'title') screen = screen === 'pause' ? 'game' : 'pause';
  if (e.code === 'KeyN' && screen === 'title') { saved = null; screen = 'game'; }
  if (e.code === 'Enter') {
    if (screen === 'title') {
      if (saved) resume();
      screen = 'game';
    } else if (game.state === 'over' || game.state === 'won') {
      game = createGame(startLevel);
      mark = null;
    }
  }
});
addEventListener('keyup', e => { if (KEYS[e.code]) input[KEYS[e.code]] = false; });
addEventListener('blur', () => {
  for (const k in input) input[k] = false;
  if (screen === 'game') screen = 'pause';
});

let last = performance.now(), acc = 0;
function frame(now) {
  acc = Math.min(acc + now - last, 100);     // fixed 60 Hz regardless of display rate
  last = now;
  while (acc >= 1000 / 60) {
    acc -= 1000 / 60;
    if (screen === 'game') {
      step(game, input);
      keepProgress();
      if (audio && !muted) for (const ev of new Set(game.events)) SOUNDS[ev]?.();
    }
  }
  draw(game);
  if (screen === 'title') {
    overlay('MARIO: TIME TWIST', ['arrows / WASD move    SPACE or Z jump',
      'SHIFT or X run    R rewind time', 'P pause    M mute', '',
      'stomp, grab coins, reach the flag',
      saved ? `ENTER: continue ${LEVELS[saved.level].name}, ${saved.lives} lives   N: start fresh`
        : 'press ENTER to start']);
  } else if (screen === 'pause') overlay('PAUSED', ['press P to resume']);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
