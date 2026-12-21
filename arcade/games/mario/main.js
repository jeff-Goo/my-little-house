// Drawing, sound and keyboard input. All art is drawn in code.
'use strict';

const canvas = document.getElementById('screen');
const ctx = canvas.getContext('2d');
ctx.imageSmoothingEnabled = false;
const VIEW_H = ROWS * TILE;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------- sprites

const PALETTE = {
  k: '#241933', w: '#FFF0CE', i: '#E4CFA0', W: '#FFFFFF',
  r: '#FF654A', R: '#D93025', y: '#FFC458', Y: '#C98F2E',
  c: '#62E5ED', C: '#2FA7B5', n: '#B0713C', N: '#7C4A24',
  l: '#CBB894', L: '#A6906B',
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

// Pip: a walking spool with ivory end caps, a dark visor and bright eyes.
const VISOR = ['.kkkkkkkkkk.', '.kkcWkkcWkk.', '.kkWWkkWWkk.', '.kkkkkkkkkk.'];
const SMALL_FEET = {
  idle: ['..kkk..kkk..', '..kkk..kkk..'],
  run0: ['..kkk..kk...', '.kkk....kkk.'],
  run1: ['...kkkkkk...', '...kkkkkk...'],
  run2: ['...kk..kkk..', '.kkk....kkk.'],
  run3: ['..kkk..kkk..', '..kkk..kk...'],
  skid: ['..kkk.kkk...', '.kkkk.kkkk..'],
  rise: ['...kkkkkk...', '............'],
  fall: ['.kkk....kkk.', 'kkk......kkk'],
  land: ['.kkk....kkk.', 'kkkk....kkkk'],
};
const BIG_LEGS = {
  idle: [
    '..kyk..kyk..', '..kyk..kyk..', '..kyk..kyk..', '..kyk..kyk..',
    '...y....y...', '...y....y...', '..kkk..kkk..', '..kkk..kkk..'],
  run0: [
    '.kyk...kyk..', '.kyk...kyk..', 'kyk.....kyk.', 'kyk.....kyk.',
    '.y.......y..', '.y.......y..', 'kkk.....kkk.', 'kkk.....kkk.'],
  run1: [
    '...kykkyk...', '...kykkyk...', '...kykkyk...', '...kykkyk...',
    '....y..y....', '....y..y....', '...kkkkkk...', '...kkkkkk...'],
  run2: [
    '..kyk...kyk.', '..kyk...kyk.', '.kyk.....kyk', '.kyk.....kyk',
    '..y.......y.', '..y.......y.', '.kkk.....kkk', '.kkk.....kkk'],
  run3: [
    '..kyk..kyk..', '..kyk..kyk..', '..kyk..kyk..', '..kyk...y...',
    '..kyk.......', '...y........', '..kkk..kkk..', '..kkk..kkk..'],
  skid: [
    '.kyk..kyk...', '.kyk..kyk...', 'kyk..kyk....', 'kyk..kyk....',
    '.y....y.....', '.y....y.....', 'kkk..kkk....', 'kkkk.kkkk...'],
  rise: [
    '..kyk..kyk..', '..kyk..kyk..', '...y....y...', '..kkk..kkk..',
    '............', '............', '............', '............'],
  fall: [
    '.kyk....kyk.', '.kyk....kyk.', 'kyk......kyk', 'kyk......kyk',
    'y..........y', 'y..........y', 'kkk......kkk', 'kkk......kkk'],
  land: [
    '..kyk..kyk..', '.kyk....kyk.', '.kyk....kyk.', 'kyk......kyk',
    'kyk......kyk', '.y........y.', 'kkk......kkk', 'kkkk....kkkk'],
};

function pipRows(big, pose) {
  const squash = pose === 'land0' ? 2 : pose === 'land1' ? 1 : 0;
  const feet = pose.startsWith('land') ? 'land' : pose;
  const rows = [];
  for (let i = 0; i < squash; i++) rows.push('............');
  rows.push('.kkkkkkkkkk.', 'kwwwwwwwwwwk');
  const yarn = (big ? 14 : 8) - squash;
  const visor = big ? 3 : 2;
  for (let i = 0; i < yarn; i++) {
    if (i >= visor && i < visor + 4) rows.push(VISOR[i - visor]);
    else rows.push(i % 3 === 1 ? '.krrRrrRrrk.' : i % 3 === 2 ? '.krRrrRrrrk.' : '.krrrrrrrrk.');
  }
  rows.push('kwwwwwwwwwwk', '.kkkkkkkkkk.');
  rows.push(...(big ? BIG_LEGS[feet] : SMALL_FEET[feet]));
  return rows;
}

const POSES = ['idle', 'run0', 'run1', 'run2', 'run3', 'skid', 'rise', 'fall', 'land0', 'land1'];
const PIP_SMALL = {}, PIP_BIG = {};
for (const po of POSES) {
  PIP_SMALL[po] = sprite(pipRows(false, po));
  PIP_BIG[po] = sprite(pipRows(true, po));
}

// Lint puff: toothed fuzz that flattens when stomped.
const LINT_A = sprite([
  '...l..l..l....', '..llllllll....', '.llllllllll...', 'llLllllllLll..',
  'llkkllllkkll..', 'llkWllllkWll..', 'llllllllllll..', '.llllllllll...',
  '.lLllllllLl...', '..llllllll....', '..RlRlRlRl....', '..lRlRlRlR....',
  '...kk..kk.....', '..kk....kk....',
]);
const LINT_B = sprite([
  '..l..l..l.....', '..llllllll....', '.llllllllll...', 'lllLllllLlll..',
  'llkkllllkkll..', 'llkWllllkWll..', 'llllllllllll..', '.llllllllll...',
  '.llLllllLll...', '..llllllll....', '..RlRlRlRl....', '..lRlRlRlR....',
  '..kk....kk....', '...kk..kk.....',
]);

// Walking thimble.
const THIMBLE_A = sprite([
  '.....kkkk.....', '....kyyyyk....', '...kyyyyyyk...', '..kyyYyyYyyk..',
  '..kyyyyyyyyk..', '.kyyYyyyyYyyk.', '.kyyyyyyyyyyk.', '.kyYyyyyyyYyk.',
  '.kyyyyyyyyyyk.', '.kyyYyyyyYyyk.', '.kyyyyyyyyyyk.', '.kyyyyyyyyyyk.',
  '.kkkkkkkkkkkk.', '.kkWWkkkkWWkk.', '.kkkkkkkkkkkk.', '..RrRrRrRr....',
  '..kk......kk..', '..kk......kk..', '.kkk......kkk.', '.kkk......kkk.',
]);
const THIMBLE_B = sprite([
  '.....kkkk.....', '....kyyyyk....', '...kyyyyyyk...', '..kyyYyyYyyk..',
  '..kyyyyyyyyk..', '.kyyYyyyyYyyk.', '.kyyyyyyyyyyk.', '.kyYyyyyyyYyk.',
  '.kyyyyyyyyyyk.', '.kyyYyyyyYyyk.', '.kyyyyyyyyyyk.', '.kyyyyyyyyyyk.',
  '.kkkkkkkkkkkk.', '.kkWWkkkkWWkk.', '.kkkkkkkkkkkk.', '..RrRrRrRr....',
  '...kk....kk...', '...kk....kk...', '..kkk....kkk..', '..kkk....kkk..',
]);

// Kickable brass wheel, two spoke phases.
const WHEEL_A = sprite([
  '.....kkkk.....', '...kkyyyykk...', '..kyyyyyyyyk..', '.kyyyykkyyyyk.',
  'kyyyyykkyyyyyk', 'kyyyyykkyyyyyk', 'kkkkkkYYkkkkkk', 'kkkkkkYYkkkkkk',
  'kyyyyykkyyyyyk', 'kyyyyykkyyyyyk', '.kyyyykkyyyyk.', '..kyyyyyyyyk..',
  '...kkyyyykk...', '.....kkkk.....',
]);
const WHEEL_B = sprite([
  '.....kkkk.....', '...kkyyyykk...', '..kykyyyykyk..', '.kyykyyyykyyk.',
  '.kyyykyykyyyk.', 'kyyyykyykyyyyk', 'kyyyyyYYyyyyyk', 'kyyyyyYYyyyyyk',
  'kyyyykyykyyyyk', '.kyyykyykyyyk.', '.kyykyyyykyyk.', '..kykyyyykyk..',
  '...kkyyyykk...', '.....kkkk.....',
]);

// ---------------------------------------------------------------- drawing

const THEMES = {
  day: {
    sky: ['#FFCCA0', '#FFE9CC'], far: '#4A55A0', mid: '#6C77C4',
    felt: '#4A55A0', feltDark: '#39427E', seam: '#FFF0CE',
    stone: '#8E97C9', stoneDark: '#5A6396',
    bobbin: '#B0713C', bobbinLight: '#D99A5C', bobbinDark: '#7C4A24',
    pipe: '#3F4A8A', pipeLight: '#7C88D6', pipeDark: '#2C3468', pipeRim: '#FFC458',
    cloud: '#FFF6E3',
  },
  cave: {
    sky: ['#392953', '#241933'], far: '#57457E', mid: '#6C549C',
    felt: '#5A4484', feltDark: '#43316A', seam: '#FFF0CE',
    stone: '#7A63A8', stoneDark: '#57457E',
    bobbin: '#8A5A33', bobbinLight: '#B0713C', bobbinDark: '#5E3C20',
    pipe: '#B0713C', pipeLight: '#D99A5C', pipeDark: '#7C4A24', pipeRim: '#FFC458',
    cloud: '#4A3670', copper: '#B0713C', copperDark: '#7C4A24',
  },
  dusk: {
    sky: ['#EF889C', '#FFC458'], far: '#8A4A6E', mid: '#B06A88',
    felt: '#7E4A66', feltDark: '#5E3650', seam: '#FFF0CE',
    stone: '#C9A0B4', stoneDark: '#96708A',
    bobbin: '#B0713C', bobbinLight: '#D99A5C', bobbinDark: '#7C4A24',
    pipe: '#C7452E', pipeLight: '#FF8A6A', pipeDark: '#8F2F1E', pipeRim: '#FFC458',
    cloud: '#FFE3D0',
  },
};

const rect = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };

function text(str, x, y, size = 8, color = '#FFF0CE', align = 'left') {
  ctx.font = `bold ${size}px "Courier New", monospace`;
  ctx.textAlign = align;
  ctx.fillStyle = '#241933';
  ctx.fillText(str, x + 1, y + 1);
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

function gear(cx, cy, r, teeth, color, angle) {
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < teeth; i++) {
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(angle + (i / teeth) * Math.PI * 2);
    ctx.fillRect(r - 2, -3, 6, 6);
    ctx.restore();
  }
  ctx.fillStyle = '#241933';
  ctx.beginPath(); ctx.arc(cx, cy, r * 0.35, 0, Math.PI * 2); ctx.fill();
}

function background(g, th, cam) {
  const grad = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  grad.addColorStop(0, th.sky[0]);
  grad.addColorStop(1, th.sky[1]);
  rect(0, 0, VIEW_W, VIEW_H, grad);
  const name = LEVELS[g.level].theme;
  const t = reduceMotion ? 0 : g.tick;
  const far = cam * 0.12, mid = cam * 0.32;

  if (name === 'day') {
    for (let i = -1; i < 4; i++) {
      const x = i * 170 - far % 170;
      rect(x + 52, 70, 7, 132, th.far);
      rect(x + 16, 74, 96, 5, th.far);
      rect(x + 96, 79, 2, 26, th.far);
      rect(x + 90, 105, 14, 10, th.far);
      ctx.strokeStyle = th.far; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x + 55, 74); ctx.lineTo(x + 80, 52); ctx.lineTo(x + 108, 74); ctx.stroke();
      ctx.lineWidth = 1;
    }
    for (let i = -1; i < 6; i++) {
      const x = i * 84 - mid % 84 + 20;
      const len = 26 + (((i % 3) + 3) % 3) * 8;
      const sway = reduceMotion ? 0 : Math.sin(t * 0.03 + i) * 2;
      rect(x, 0, 1, len, '#24193366');
      ctx.fillStyle = ((i % 2) + 2) % 2 ? '#FFF0CE' : '#FF654A';
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.moveTo(x - 8, len); ctx.lineTo(x + 9, len);
      ctx.lineTo(x + 9 + sway, len + 26); ctx.lineTo(x - 8 + sway, len + 26);
      ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1;
    }
  } else if (name === 'cave') {
    for (let i = -1; i < 4; i++) {
      const x = i * 150 - far % 150;
      gear(x + 40, 62, 22, 8, th.copperDark, t * 0.01 + i);
      gear(x + 74, 84, 13, 7, th.copper, -t * 0.016 + i);
      rect(x + 104, 0, 6, 96, th.copperDark);
      rect(x + 100, 92, 14, 6, th.copper);
      const vc = ['#FF654A', '#62E5ED', '#FFC458'][((i % 3) + 3) % 3];
      const glow = reduceMotion ? 0.6 : 0.5 + 0.3 * Math.sin(t * 0.05 + i * 2);
      rect(x + 122, 122, 34, 42, '#4A3670');
      rect(x + 125, 128, 28, 33, vc);
      ctx.globalAlpha = 0.22 * glow;
      rect(x + 116, 116, 46, 52, vc);
      ctx.globalAlpha = 1;
    }
    for (let i = -1; i < 7; i++) {
      const x = i * 64 - mid % 64 + 10;
      const len = 30 + (((i % 4) + 4) % 4) * 12;
      rect(x, 0, 1, len, '#FFF0CE44');
      rect(x - 2, len, 5, 6, th.bobbin);
    }
  } else {
    ctx.fillStyle = th.far;
    for (let i = -1; i < 5; i++) {
      const x = i * 130 - far % 130;
      ctx.beginPath();
      ctx.moveTo(x, 208); ctx.lineTo(x + 65, 92 + (((i % 2) + 2) % 2) * 30); ctx.lineTo(x + 130, 208);
      ctx.closePath(); ctx.fill();
    }
    const patch = ['#FF654A', '#FFC458', '#62E5ED', '#FFF0CE'];
    for (let i = -1; i < 6; i++) {
      const x = i * 96 - mid % 96 + 30;
      const bob = reduceMotion ? 0 : Math.sin(t * 0.04 + i * 1.7) * 3;
      const y = 34 + (((i % 3) + 3) % 3) * 20 + bob;
      rect(x, 0, 1, y, '#24193355');
      ctx.save();
      ctx.translate(x, y + 12);
      const quad = [[0, -12, 12, 0], [12, 0, 0, 12], [0, 12, -12, 0], [-12, 0, 0, -12]];
      quad.forEach(([ax, ay, bx, by], q) => {
        ctx.fillStyle = patch[((i + q) % 4 + 4) % 4];
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(ax, ay); ctx.lineTo(bx, by);
        ctx.closePath(); ctx.fill();
      });
      ctx.strokeStyle = '#241933';
      ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(12, 0); ctx.lineTo(0, 12); ctx.lineTo(-12, 0);
      ctx.closePath(); ctx.stroke();
      ctx.restore();
    }
  }

  ctx.fillStyle = th.cloud;
  for (let i = -1; i < 6; i++) {
    const x = i * 90 - far % 90;
    ctx.beginPath(); ctx.ellipse(x + 40, VIEW_H - 4, 55, 16, 0, Math.PI, 0); ctx.fill();
  }
}

function drawTile(g, t, x, y, tx, ty, th) {
  const seam = !SOLID.has(tileAt(g, tx, ty - 1));
  switch (t) {
    case '#':
      rect(x, y, 16, 16, th.felt);
      rect(x + 3, y + 7, 2, 1, th.feltDark); rect(x + 10, y + 11, 2, 1, th.feltDark);
      if (seam) {
        rect(x, y, 16, 2, th.seam);
        for (let i = 1; i < 16; i += 5) rect(x + i, y + 2, 2, 2, th.feltDark);
      }
      break;
    case 'X':
      rect(x, y, 16, 16, th.stone);
      rect(x, y + 14, 16, 2, th.stoneDark); rect(x + 14, y, 2, 16, th.stoneDark);
      ctx.fillStyle = th.stoneDark;
      for (let i = 0; i < 16; i += 4) {
        ctx.beginPath(); ctx.moveTo(x + i, y + 5); ctx.lineTo(x + i + 2, y + 8); ctx.lineTo(x + i + 4, y + 5);
        ctx.closePath(); ctx.fill();
      }
      if (seam) rect(x, y, 16, 2, th.seam);
      break;
    case 'B':
      rect(x, y, 16, 16, th.bobbin);
      rect(x + 1, y + 1, 14, 2, th.bobbinLight); rect(x + 1, y + 13, 14, 2, th.bobbinLight);
      for (let yy = 4; yy < 13; yy += 2) rect(x + 3, y + yy, 10, 1, th.bobbinDark);
      ctx.strokeStyle = '#241933';
      ctx.beginPath(); ctx.moveTo(x + 9, y + 2); ctx.lineTo(x + 7, y + 6);
      ctx.lineTo(x + 10, y + 9); ctx.lineTo(x + 8, y + 14); ctx.stroke();
      if (seam) rect(x, y, 16, 2, th.seam);
      break;
    case '?': case 'M': case 'S': {
      const dim = !reduceMotion && g.tick % 48 >= 32;
      rect(x, y, 16, 16, dim ? '#E4CFA0' : '#FFF0CE');
      rect(x, y, 16, 1, '#FFFFFF'); rect(x, y + 15, 16, 1, '#241933');
      ctx.strokeStyle = '#241933'; ctx.strokeRect(x + 1.5, y + 1.5, 13, 13);
      if (t === '?') {
        ctx.strokeStyle = '#FF654A'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x + 8, y + 8, 4, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = 1;
        rect(x + 7, y + 7, 2, 2, '#FFC458');
      } else if (t === 'M') {
        rect(x + 4, y + 4, 3, 8, '#FF654A'); rect(x + 9, y + 4, 3, 8, '#FF654A');
        rect(x + 3, y + 2, 5, 2, '#FFC458'); rect(x + 8, y + 2, 5, 2, '#FFC458');
        rect(x + 3, y + 12, 5, 2, '#FFC458'); rect(x + 8, y + 12, 5, 2, '#FFC458');
      } else {
        ctx.fillStyle = '#62E5ED';
        ctx.beginPath(); ctx.moveTo(x + 9, y + 2); ctx.lineTo(x + 5, y + 9); ctx.lineTo(x + 8, y + 9);
        ctx.lineTo(x + 7, y + 14); ctx.lineTo(x + 11, y + 7); ctx.lineTo(x + 8, y + 7);
        ctx.closePath(); ctx.fill();
      }
      break;
    }
    case 'U':
      rect(x, y, 16, 16, '#C98F2E');
      rect(x + 2, y + 2, 12, 12, '#241933');
      rect(x + 3, y + 3, 10, 10, '#3A2A4A');
      for (const [rx, ry] of [[1, 1], [13, 1], [1, 13], [13, 13]]) rect(x + rx, y + ry, 2, 2, '#FFC458');
      break;
    case '[': case ']': case '{': case '}': {
      const lip = t === '[' || t === ']', left = t === '[' || t === '{';
      const bx = lip ? x : x + (left ? 2 : 0), bw = lip ? 16 : 14;
      rect(bx, y, bw, 16, th.pipe);
      for (let yy = 2; yy < 16; yy += 3) rect(bx + 1, y + yy, bw - 2, 1, th.pipeLight);
      if (left) rect(bx + 2, y, 2, 16, th.pipeLight); else rect(bx + bw - 4, y, 3, 16, th.pipeDark);
      if (lip) {
        rect(x, y, 16, 3, th.pipeRim); rect(x, y + 13, 16, 3, th.pipeRim);
        if (seam) rect(x, y, 16, 2, th.seam);
      }
      break;
    }
    case 'o': {
      const w = 2 + Math.abs(Math.sin((reduceMotion ? 0 : g.tick) * 0.08 + x * 0.1)) * 8;
      const cx = x + 8;
      rect(cx - w / 2, y + 3, w, 10, '#FFC458');
      rect(cx - w / 2, y + 3, w, 1, '#FFF0CE');
      if (w > 4) {
        rect(cx - w / 2 + 1, y + 5, w - 2, 6, '#C98F2E');
        rect(cx - Math.max(1, w / 2 - 2), y + 6, Math.max(2, w - 4), 4, '#241933');
      }
      break;
    }
    case 'F': {
      const glow = reduceMotion ? 0.5 : 0.5 + 0.5 * Math.sin(g.tick * 0.1);
      rect(x + 6, y, 4, 16, `rgba(98,229,237,${0.15 + 0.2 * glow})`);
      rect(x + 7, y, 2, 16, '#FFF0CE');
      for (let yy = 1; yy < 16; yy += 4) rect(x + 6, y + yy, 4, 1, '#62E5ED');
      if (ty === 3) {
        rect(x + 5, y - 6, 6, 6, '#FFC458');
        rect(x + 7, y - 4, 2, 2, '#241933');
      }
      break;
    }
  }
}

function flip(img, x, y, left) {
  ctx.save();
  ctx.translate(Math.round(x) + (left ? img.width : 0), Math.round(y));
  ctx.scale(left ? -1 : 1, 1);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

function drawPlayer(g, cam) {
  const p = g.p;
  if (p.inv && g.tick % 6 < 3) return;
  const frames = p.big ? PIP_BIG : PIP_SMALL;
  let pose;
  if (p.land > 0) pose = p.land > 4 ? 'land0' : 'land1';
  else if (!p.onGround) pose = p.vy < 0 ? 'rise' : 'fall';
  else if (p.vx * p.face < -0.4) pose = 'skid';
  else if (Math.abs(p.vx) > 0.2) pose = 'run' + (Math.floor(p.anim / 5) % 4);
  else pose = 'idle';
  const img = frames[pose];
  const px = Math.round(p.x - cam), py = Math.round(p.y + p.h - img.height);

  const wave = reduceMotion ? 0 : Math.sin(g.tick * 0.25) * 2;
  const len = 6 + Math.min(8, Math.abs(p.vx) * 2.5);
  const tx0 = px + (p.face > 0 ? 1 : 11), ty0 = py + (p.big ? 10 : 6);
  ctx.strokeStyle = '#FF654A'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(tx0, ty0);
  ctx.quadraticCurveTo(tx0 - p.face * len * 0.5, ty0 + wave, tx0 - p.face * len, ty0 + 2 + wave * 0.5);
  ctx.stroke();

  flip(img, p.x - cam, p.y + p.h - img.height, p.face < 0);

  if (p.star) {
    for (let i = 0; i < 4; i++) {
      const a = g.tick * 0.15 + i * Math.PI / 2;
      rect(px + 5 + Math.cos(a) * 9, py + img.height / 2 + Math.sin(a) * 10, 2, 2,
        i % 2 ? '#62E5ED' : '#FFC458');
    }
  }
  if (pose === 'skid') rect(px + (p.face > 0 ? -2 : 12), py + img.height - 2, 2, 2, '#FFF0CE88');
}

function drawShuttle(x, y, e) {
  x = Math.round(x); y = Math.round(y);
  ctx.fillStyle = '#241933';
  ctx.beginPath();
  ctx.moveTo(x, y + 3); ctx.lineTo(x + 8, y); ctx.lineTo(x + e.w - 8, y); ctx.lineTo(x + e.w, y + 3);
  ctx.lineTo(x + e.w - 8, y + 6); ctx.lineTo(x + 8, y + 6);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#B0713C';
  ctx.beginPath();
  ctx.moveTo(x + 2, y + 3); ctx.lineTo(x + 9, y + 1); ctx.lineTo(x + e.w - 9, y + 1);
  ctx.lineTo(x + e.w - 2, y + 3); ctx.lineTo(x + e.w - 9, y + 5); ctx.lineTo(x + 9, y + 5);
  ctx.closePath(); ctx.fill();
  rect(x + 16, y + 1, 16, 4, '#FF654A');
  for (let i = 17; i < 32; i += 3) rect(x + i, y + 1, 1, 4, '#C93A26');
  rect(x, y + 2, 3, 2, '#FFC458'); rect(x + e.w - 3, y + 2, 3, 2, '#FFC458');
}

function drawEntity(g, e, cam) {
  const x = e.x - cam;
  if (!e.alive || x < -64 || x > VIEW_W + 16) return;
  if (e.type === 'lift') { drawShuttle(x, e.y, e); return; }
  const step = Math.floor(g.tick / 8) % 2 === 0;
  if (e.type === 'goomba') {
    if (e.squash) ctx.drawImage(LINT_A, Math.round(x), Math.round(e.y + 9), 14, 5);
    else flip(step ? LINT_A : LINT_B, x, e.y, e.vx > 0);
  } else if (e.shell) {
    flip(e.vx && Math.floor(g.tick / 4) % 2 ? WHEEL_B : WHEEL_A, x, e.y, false);
  } else {
    flip(step ? THIMBLE_A : THIMBLE_B, x, e.y, e.vx < 0);
  }
}

function eyeletIcon(x, y) {
  rect(x + 2, y, 4, 1, '#FFC458'); rect(x + 1, y + 1, 6, 1, '#FFC458');
  rect(x, y + 2, 8, 4, '#FFC458'); rect(x + 1, y + 6, 6, 1, '#FFC458');
  rect(x + 2, y + 7, 4, 1, '#FFC458'); rect(x + 3, y + 3, 2, 2, '#241933');
}

function spoolIcon(x, y) {
  rect(x, y, 8, 2, '#FFF0CE'); rect(x + 2, y + 2, 4, 4, '#FF654A'); rect(x, y + 6, 8, 2, '#FFF0CE');
}

function drawStitch(x, y, frac) {
  ctx.save();
  ctx.strokeStyle = '#1E4A52'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x, y + 4); ctx.lineTo(x + 4, y); ctx.lineTo(x + 8, y + 4); ctx.stroke();
  if (frac > 0) {
    ctx.beginPath(); ctx.rect(x - 1, y - 2, 8 * frac + 1, 8); ctx.clip();
    ctx.strokeStyle = '#62E5ED';
    ctx.beginPath(); ctx.moveTo(x, y + 4); ctx.lineTo(x + 4, y); ctx.lineTo(x + 8, y + 4); ctx.stroke();
  }
  ctx.restore();
}

function drawHUD(g) {
  rect(0, 0, VIEW_W, 14, 'rgba(36,25,51,0.88)');
  rect(0, 14, VIEW_W, 1, '#FFC45866');
  text(`SCORE ${String(g.score).padStart(6, '0')}`, 6, 10);
  eyeletIcon(96, 3);
  text(`x${g.coins}`, 108, 10, 8, '#FFC458');
  text(`${g.level + 1}-${LEVELS[g.level].name.toUpperCase()}`, 150, 10);
  text(`TIME ${Math.ceil(g.time / FPS)}`, 288, 10);
  spoolIcon(344, 3);
  text(`x${g.lives}`, 356, 10);
  text('R', 6, 24, 8, '#62E5ED');
  for (let i = 0; i < 6; i++) {
    const frac = Math.max(0, Math.min(1, (g.energy - i * 60) / 60));
    drawStitch(16 + i * 11, 18, frac);
  }
}

function overlay(title, lines) {
  rect(0, 0, VIEW_W, VIEW_H, 'rgba(36,25,51,0.78)');
  text(title, VIEW_W / 2, 92, 22, '#FFC458', 'center');
  lines.forEach((l, i) => text(l, VIEW_W / 2, 120 + i * 14, 10, '#FFF0CE', 'center'));
}

function drawRewind(g, cam) {
  rect(0, 0, VIEW_W, VIEW_H, 'rgba(98,229,237,0.10)');
  const h = g.history;
  const pts = [];
  [6, 14, 24].forEach((o, i) => {
    const s = h[h.length - 1 - o];
    if (!s) return;
    pts.push([Math.round(s.p.x - cam) + 6, Math.round(s.p.y) + s.p.h / 2]);
    ctx.globalAlpha = 0.30 - i * 0.08;
    const img = (s.p.big ? PIP_BIG : PIP_SMALL).idle;
    flip(img, s.p.x - cam, s.p.y + s.p.h - img.height, s.p.face < 0);
    ctx.globalAlpha = 1;
  });
  if (pts.length) {
    ctx.strokeStyle = '#62E5ED'; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(g.p.x - cam) + 6, Math.round(g.p.y) + g.p.h / 2);
    for (const [x, y] of pts) ctx.lineTo(x, y);
    ctx.stroke();
  }
  text('<< REWINDING', VIEW_W / 2, 56, 12, '#62E5ED', 'center');
}

function draw(g) {
  const th = THEMES[LEVELS[g.level].theme];
  const cam = Math.round(g.camX);
  background(g, th, cam);
  const first = Math.floor(cam / TILE);
  for (let ty = 0; ty < ROWS; ty++) {
    for (let tx = first; tx <= first + VIEW_W / TILE + 1; tx++) {
      if (tx < 0 || tx >= g.width) continue;
      const t = g.map[ty][tx];
      if (t !== ' ') drawTile(g, t, tx * TILE - cam, ty * TILE, tx, ty, th);
    }
  }
  for (const e of g.ents) drawEntity(g, e, cam);
  drawPlayer(g, cam);
  for (const q of g.popups) text(q.text, Math.round(q.x - cam) + 8, Math.round(q.y), 8, '#FFF0CE', 'center');
  drawHUD(g);

  if (g.rewinding) drawRewind(g, cam);
  else if (g.state === 'dead') {
    rect(0, 0, VIEW_W, VIEW_H, 'rgba(36,25,51,0.45)');
    text('THREAD SNAPPED!', VIEW_W / 2, 100, 20, '#FF654A', 'center');
    if (g.energy > 0 && g.history.length > 0)
      text('HOLD  R  TO REWIND THE WEAVE', VIEW_W / 2, 124, 10, '#62E5ED', 'center');
  } else if (g.state === 'clear') {
    text('SEAM COMPLETE!', VIEW_W / 2, 100, 20, '#FFC458', 'center');
  } else if (g.state === 'over') {
    overlay('GAME OVER', [`SCORE ${g.score}`, 'PRESS ENTER TO RESTART']);
  } else if (g.state === 'won') {
    overlay('ALL SEAMS FINISHED!', [`FINAL SCORE ${g.score}`, `EYELETS ${g.coins}`, 'PRESS ENTER TO PLAY AGAIN']);
  }
}

// ---------------------------------------------------------------- title

function drawNeedle() {
  ctx.save();
  ctx.translate(200, 62); ctx.rotate(-0.06);
  ctx.fillStyle = '#C9C2D8';
  ctx.beginPath();
  ctx.moveTo(-168, 0); ctx.lineTo(-120, -3); ctx.lineTo(140, -4); ctx.lineTo(152, 0);
  ctx.lineTo(140, 4); ctx.lineTo(-120, 3);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#FFF0CE';
  ctx.fillRect(-120, -3, 250, 2);
  ctx.fillStyle = '#241933';
  ctx.beginPath(); ctx.ellipse(132, 0, 7, 2.6, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#FFC458'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.ellipse(132, 0, 8, 3.4, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

const threadY = (x, t) => 97 + Math.sin(x * 0.11 + t * 2) * 5;

function titleThread(t, x0, x1) {
  ctx.strokeStyle = '#FF654A'; ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (x0 > 250) {
    ctx.moveTo(332, 54);
    ctx.bezierCurveTo(310, 66, 282, 80, 252, threadY(252, t));
    for (let x = 248; x >= x1; x -= 4) ctx.lineTo(x, threadY(x, t));
  } else {
    const step = x1 >= x0 ? 4 : -4;
    ctx.moveTo(x0, threadY(x0, t));
    for (let x = x0 + step; step > 0 ? x <= x1 : x >= x1; x += step) ctx.lineTo(x, threadY(x, t));
  }
  ctx.stroke();
  ctx.lineWidth = 1;
}

function drawTitle() {
  const grad = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  grad.addColorStop(0, '#2E2140'); grad.addColorStop(1, '#241933');
  rect(0, 0, VIEW_W, VIEW_H, grad);
  gear(66, 196, 42, 10, 'rgba(255,240,206,0.06)', 0.3);
  gear(346, 190, 30, 8, 'rgba(255,240,206,0.05)', 0.1);
  const t = reduceMotion ? 0 : performance.now() * 0.001;

  drawNeedle();
  titleThread(t, 332, 108);
  spoolIcon(100, 96);

  ctx.font = 'bold 34px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#241933';
  ctx.fillText('RAVEL RUN', VIEW_W / 2 + 2, 110);
  ctx.fillStyle = '#FFF0CE';
  ctx.fillText('RAVEL RUN', VIEW_W / 2, 108);
  for (const [a, b] of [[130, 150], [190, 210], [250, 268]]) titleThread(t, a, b);

  text('织时快跑', VIEW_W / 2, 128, 10, '#FFC458', 'center');
  text('ARROWS / A D MOVE     SPACE / Z JUMP', VIEW_W / 2, 152, 8, '#FFF0CE', 'center');
  text('SHIFT / X RUN     R REWIND TIME', VIEW_W / 2, 166, 8, '#FFF0CE', 'center');
  text('P PAUSE     M MUTE', VIEW_W / 2, 180, 8, '#FFF0CE', 'center');
  text('STOMP THE LINT - GRAB EYELETS - REACH THE FINISH SEAM', VIEW_W / 2, 198, 8, '#C9B8E8', 'center');
  if (saved)
    text(`ENTER: RESUME ${LEVELS[saved.level].name.toUpperCase()} (${saved.lives} LIVES)    N: NEW RUN`,
      VIEW_W / 2, 220, 8, '#62E5ED', 'center');
  else
    text('PRESS ENTER TO START', VIEW_W / 2, 220, 8, '#62E5ED', 'center');
}

// ---------------------------------------------------------------- sound

let audio = null, muted = false, whirr = null;

function ensureAudio() {
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch (e) { audio = null; }
}

function tone(freq, to, dur, type = 'square', delay = 0) {
  if (!audio) return;
  try {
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
  } catch (e) { /* audio failure must never interrupt gameplay */ }
}

function startWhirr() {
  if (!audio || muted || whirr) return;
  try {
    const t = audio.currentTime;
    const o = audio.createOscillator(), v = audio.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(560, t);
    o.frequency.exponentialRampToValueAtTime(140, t + 1.4);
    v.gain.setValueAtTime(0.045, t);
    o.connect(v).connect(audio.destination);
    o.start();
    whirr = { o, v, at: t };
  } catch (e) { whirr = null; }
}

function stopWhirr() {
  if (!whirr) return;
  try {
    const { o, v } = whirr;
    v.gain.setTargetAtTime(0, audio.currentTime, 0.05);
    o.stop(audio.currentTime + 0.2);
  } catch (e) { /* ignore */ }
  whirr = null;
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
const JUMP_CODES = ['Space', 'ArrowUp', 'KeyW', 'KeyZ', 'KeyK'];
const down = new Set();
let jumpLatch = false;
const input = { left: false, right: false, run: false, jump: false, rewind: false };

function readInput() {
  input.left = down.has('ArrowLeft') || down.has('KeyA');
  input.right = down.has('ArrowRight') || down.has('KeyD');
  input.run = down.has('ShiftLeft') || down.has('ShiftRight') || down.has('KeyX') || down.has('KeyJ');
  input.jump = jumpLatch || JUMP_CODES.some(c => down.has(c));
  input.rewind = down.has('KeyR');
}

function flushInput() {
  down.clear();
  jumpLatch = false;
  readInput();
}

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
  if (KEYS[e.code]) {
    down.add(e.code);
    if (JUMP_CODES.includes(e.code) && !e.repeat) jumpLatch = true;
    e.preventDefault();
  }
  ensureAudio();
  if (e.repeat) return;
  if (e.code === 'Escape') parent.postMessage('arcade:exit', '*');
  if (e.code === 'KeyM') { muted = !muted; if (muted) stopWhirr(); }
  if (e.code === 'KeyP' && screen !== 'title') {
    screen = screen === 'pause' ? 'game' : 'pause';
    flushInput();
    stopWhirr();
  }
  if (e.code === 'KeyN' && screen === 'title') { saved = null; screen = 'game'; flushInput(); }
  if (e.code === 'Enter') {
    if (screen === 'title') {
      if (saved) resume();
      screen = 'game';
      flushInput();
    } else if (game.state === 'over' || game.state === 'won') {
      game = createGame(startLevel);
      mark = null;
    }
  }
});
addEventListener('keyup', e => { down.delete(e.code); });
addEventListener('blur', () => {
  flushInput();
  stopWhirr();
  if (screen === 'game') screen = 'pause';
});
addEventListener('pointerdown', ensureAudio);

let last = performance.now(), acc = 0;
function frame(now) {
  acc = Math.min(acc + now - last, 100);     // fixed 60 Hz regardless of display rate
  last = now;
  while (acc >= 1000 / 60) {
    acc -= 1000 / 60;
    if (screen === 'game') {
      readInput();
      step(game, input);
      jumpLatch = false;                   // a short press lasts one forward step
      if (game.rewinding) startWhirr(); else stopWhirr();
      keepProgress();
      if (audio && !muted) for (const ev of new Set(game.events)) SOUNDS[ev]?.();
    }
  }
  if (whirr && audio && audio.currentTime - whirr.at > 1.4) { stopWhirr(); startWhirr(); }
  draw(game);
  if (screen === 'title') drawTitle();
  else if (screen === 'pause') overlay('PAUSED', ['PRESS P TO RESUME', 'M TOGGLES SOUND']);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);