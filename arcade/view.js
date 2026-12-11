// Press V to switch between third person (behind the kid) and first person
// (through the kid's eyes). Uses the rooms from room.js and gallery.js.
'use strict';

const EYE = 1.7, TURN_SPEED = 2.4, CEILING = 5;
let firstPerson = false;
try { firstPerson = localStorage.getItem('gameroom-view') === 'first'; } catch {}

const viewHint = document.getElementById('viewHint');
function describeView() {
  viewHint.textContent = firstPerson
    ? 'V: third person  ·  ↑↓ walk  ·  ←→ turn  ·  A D side-step'
    : 'V: first person';
}
describeView();

function toggleView() {
  firstPerson = !firstPerson;
  try { localStorage.setItem('gameroom-view', firstPerson ? 'first' : 'third'); } catch {}
  clearKeys();
  snapCamera = true;
  describeView();
}

// Where the keys send the kid, as a direction on the floor.
function walkDirection(held, dt) {
  const up = held('ArrowUp', 'KeyW'), down = held('ArrowDown', 'KeyS');
  if (!firstPerson) {
    return [held('ArrowRight', 'KeyD') - held('ArrowLeft', 'KeyA'), down - up];
  }
  kid.face += (held('ArrowLeft') - held('ArrowRight')) * TURN_SPEED * dt;
  const ahead = up - down, side = held('KeyD') - held('KeyA');
  const sin = Math.sin(kid.face), cos = Math.cos(kid.face);
  // Round tiny leftovers to zero, so "no movement" really is none.
  const tidy = v => Math.abs(v) < 1e-9 ? 0 : v;
  return [tidy(ahead * sin - side * cos), tidy(ahead * cos + side * sin)];
}

// In first person only what is in front of the eyes can be chosen.
const inSight = (x, z) => !firstPerson ||
  (x - kid.x) * Math.sin(kid.face) + (z - kid.z) * Math.cos(kid.face) > 0;

function eyeCamera(aspect) {
  return mul(perspective(aspect < 1 ? 1.3 : 1.1, aspect, 0.1, 100),
    chain(rotX(-0.07), rotY(Math.PI - kid.face), translate(-kid.x, -EYE, -kid.z)));
}

// A flat ceiling with rows of lamps.
function ceiling(x0, x1, z0, z1, color) {
  box((x0 + x1) / 2, CEILING + 0.1, (z0 + z1) / 2, x1 - x0, 0.2, z1 - z0, color, 0.6);
  for (let x = x0 + 3; x < x1 - 1; x += 6) {
    for (let z = z0 + 3; z < z1 - 1; z += 6) box(x, CEILING - 0.05, z, 1.4, 0.1, 1.4, '#fff3c4', 1);
  }
}

// A sign on a wall that runs front to back. `turn` says which way it faces.
function sideSign(tex, x, turn) {
  draw(QUAD, chain(translate(x, 3.9, (DOOR0 + DOOR1) / 2), rotY(turn), scale(2.8, 0.85, 1)), null, tex, 1);
}

// The parts you can only see from inside: front walls, ceilings, the wall over the door.
function drawIndoors() {
  const end = galleryEnd(), mid = FRONT_Z + 0.2;
  const warm = inRoom() ? COLORS[place % COLORS.length][1] : '#f3e6cc';
  box((WALL + end) / 2, 2.5, mid, end - WALL, 5, 0.4, warm);
  ceiling(WALL, end, GZ, FRONT_Z, '#e9dcc0');
  if (inRoom()) return;
  box(0, 2.5, mid, WALL * 2, 5, 0.4, '#5b6fc4');
  ceiling(-WALL, WALL, BACK, FRONT_Z, '#3b4789');
  box(WALL, 4.1, (DOOR0 + DOOR1) / 2, 0.4, 1.8, DOOR1 - DOOR0, '#4a5aa8');
  box(WALL, 2.5, (DOOR1 + FRONT_Z) / 2, 0.38, 5, FRONT_Z - DOOR1, '#4a5aa8');
  sideSign(toPhotos, WALL - 0.22, -Math.PI / 2);
  sideSign(toGames, WALL + 0.22, Math.PI / 2);
}
