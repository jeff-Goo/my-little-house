// Press V to switch between third person (behind the kid) and first person
// (through the kid's eyes). Uses the rooms from room.js and gallery.js.
'use strict';

const EYE = 1.7, TURN_SPEED = 2.4, CEILING = 5;
let firstPerson = false;
try { firstPerson = localStorage.getItem('gameroom-view') === 'first'; } catch {}

const viewHint = document.getElementById('viewHint');
function describeView() {
  viewHint.textContent = firstPerson
    ? 'V: third person  ·  W S walk  ·  A D side-step  ·  mouse or drag to turn\nQ Z look up / down  ·  R level\nC crouch  ·  X crawl  ·  F punch'
    : 'V: first person\ndrag to orbit  ·  Q Z tilt\nwheel zoom  ·  R reset\nC crouch  ·  X crawl  ·  F punch';
}
describeView();

function toggleView() {
  if (typeof houseCinema !== 'undefined') houseCinema.forgetView?.();
  firstPerson = !firstPerson;
  try { localStorage.setItem('gameroom-view', firstPerson ? 'first' : 'third'); } catch {}
  clearKeys();
  describeView();
}

// Where the keys send the kid, as a direction on the floor. room.js never hands keyboard arrows
// on (they are the wall-screen remote), so walking is WASD and the touch stick.
function walkDirection(held, dt) {
  const up = held('ArrowUp', 'KeyW'), down = held('ArrowDown', 'KeyS');
  // Round tiny leftovers to zero, so "no movement" really is none.
  const tidy = v => Math.abs(v) < 1e-9 ? 0 : v;
  if (!firstPerson) {
    // Screen-relative: "up" walks away from the camera at any orbit angle. Yaw 0
    // gives the old [right - left, down - up] exactly. Walking never turns the yaw.
    const b = cameraRig.moveBasis(cameraRig.yaw);
    const side = held('ArrowRight', 'KeyD') - held('ArrowLeft', 'KeyA'), ahead = up - down;
    return [tidy(side * b.right.x + ahead * b.forward.x), tidy(side * b.right.z + ahead * b.forward.z)];
  }
  kid.face += (held('ArrowLeft') - held('ArrowRight')) * TURN_SPEED * dt;
  const ahead = up - down, side = held('KeyD') - held('KeyA');
  const sin = Math.sin(kid.face), cos = Math.cos(kid.face);
  return [tidy(ahead * sin - side * cos), tidy(ahead * cos + side * sin)];
}

// In first person only what is in front of the eyes can be chosen.
const inSight = (x, z) => !firstPerson ||
  (x - kid.x) * Math.sin(kid.face) + (z - kid.z) * Math.cos(kid.face) > 0;

// Through the kid's eyes, with the rig's current pitch (+ = looking up).
// The render loop uses cameraRig.frame(); this stays for tools and old callers.
function eyeCamera(aspect) {
  return cameraRig.firstPersonViewProj(kid.x, kid.z, kid.face, aspect, cameraRig.pitch);
}

// A flat ceiling with rows of lamps.
function ceiling(x0, x1, z0, z1, color) {
  box((x0 + x1) / 2, CEILING + 0.1, (z0 + z1) / 2, x1 - x0, 0.2, z1 - z0, color, 0.6);
  for (let x = x0 + 3; x < x1 - 1; x += 6) {
    for (let z = z0 + 3; z < z1 - 1; z += 6) box(x, CEILING - 0.05, z, 1.4, 0.1, 1.4, '#fff3c4', 1);
  }
}

// Photo gallery front wall and ceiling.
function drawIndoors() {
  const end = galleryEnd();
  // The hallway's south wall stands nearer, as far from the middle as the north one: doors hang on both.
  const face = !inRoom() && typeof SZ !== 'undefined' ? SZ : FRONT_Z, back = FRONT_Z + 0.4;
  const warm = inRoom() ? COLORS[place % COLORS.length][1] : '#f3e6cc';
  const tagged = typeof cutGroup === 'function' ? cutGroup : (group, fn) => fn();
  if (inRoom() && typeof drawBase === 'function') drawBase(WALL - .4, end + .4, GZ - .4, FRONT_Z + .4);
  tagged('gallery-south', () => {
    box((WALL + end) / 2, 2.5, (face + back) / 2, end - WALL, 5, back - face, warm);
    if (inRoom() && typeof drawGallerySouth === 'function') drawGallerySouth();
    if (!inRoom() && typeof drawHallWall === 'function') drawHallWall('S');
  });
  tagged('gallery-ceil', () => ceiling(WALL, end, GZ, FRONT_Z, '#e9dcc0'));
}
