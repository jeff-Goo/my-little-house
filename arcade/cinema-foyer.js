'use strict';
// 小屋 2.0 「暗光廊道」: the cinema's real entrance, in cinema-local metres.
// The hall door (x = 12, |z| < 1.84) slides apart. Behind it:
//   light-lock vestibule  x 9.6 .. 12, |z| < 1.84, an oxblood velvet curtain at x 9.6
//   dim corridor          x 6.6 .. 9.6, z -1.84 .. 5.88: velvet over walnut, two warm
//                         amber floor runners, four backlit vintage poster frames,
//                         brass sconces at y 2.2, a dark ceiling with tiny downlights
//   放映室 booth           x 6.6 .. 12, z < -1.84, enclosed, with a warm projector window
//   rear aisle entrance   the x 6.6 wall stops at z 4.0; a second velvet curtain opens
//                         west into the aisle behind the loveseat, like a real theatre
// Nothing reaches x <= 6.5: every seat (|x| <= 4.4) and the screen (|x| <= 3.2) keep
// their sightlines and the wall projection. cinema.js is untouched: media-rooms.js
// draws this in place of the cinema's own east wall dressing (group 'cinema-east').
// Static parts are cached batches (one per material); posters are painted once.
// Both curtains part by themselves for anyone near (update), and are solid while
// drawn (blocked). walkable() stays stateless: it knows the walls, not the velvet.
const cinemaFoyer = (() => {
  const W1 = 6.6, W2 = 9.6, DOOR = 12, VEST = 1.84, BACK = 5.88, NORTH = -5.15, OPEN_Z = 4.0, CEIL = 4.1;
  const R = .45;
  const C = { velvet: '#5a1622', velvetHi: '#7a2232', walnut: '#3e2418', walnutHi: '#5e3a26', brass: '#c9984f',
    brassHi: '#e8c27a', amber: '#ffb45a', ceiling: '#1c1216', floor: '#2a1c20', carpet: '#4e1520', glow: '#ffd9a0' };
  // Solid walls, cinema-local [x, y, z, w, h, d]: they collide and block the camera.
  const WALLS = Object.freeze([
    [W1 + .08, 2.5, (NORTH + OPEN_Z) / 2, .16, 5, OPEN_Z - NORTH],            // corridor / booth west wall
    [(W1 + .16 + DOOR) / 2, CEIL / 2, -VEST - .08, DOOR - W1 - .16, CEIL, .16], // booth south wall
    [W2 + .08, CEIL / 2, (VEST + BACK) / 2, .16, CEIL, BACK - VEST],            // store wall, corridor east
    [(W2 + .16 + DOOR) / 2, CEIL / 2, VEST + .08, DOOR - W2 - .16, CEIL, .16], // vestibule south wall
    [(W1 + .16 + DOOR) / 2, 4.6, (NORTH + BACK) / 2, DOOR - W1 - .16, .8, BACK - NORTH],   // void above the low ceiling
  ].map(Object.freeze));
  const CEILING = Object.freeze([(W1 + .16 + DOOR) / 2, CEIL + .05, (NORTH + BACK) / 2, DOOR - W1 - .16, .1, BACK - NORTH]);

  // ---- automatic bi-parting curtains. open runs 0 (drawn) .. 1 (stacked at the jambs).
  const OPEN_S = .50, HOLD_S = 1.0, SENSE_X = 2.4, SAFE_X = .78, SHOULDER = .34, CLOTH_X = .40, JAMB = .02;
  const CURTAINS = Object.freeze([
    { id: 'vestibule', x: W2, z0: -VEST, z1: VEST, h: 3.9, stack: .20, pleatsPerSide: 6, senseEast: 3.6 },
    { id: 'aisle', x: W1 + .08, z0: OPEN_Z, z1: BACK, h: 3.9, stack: .16, pleatsPerSide: 4, senseEast: SENSE_X },
  ].map(c => Object.freeze({ ...c, zc: (c.z0 + c.z1) / 2, halfSpan: (c.z1 - c.z0) / 2 })));
  const live = Object.fromEntries(CURTAINS.map(c => [c.id, { open: 0, want: false, hold: 0, reversals: 0 }]));
  const clamp01 = t => Math.max(0, Math.min(1, t));
  const ease = t => t * t * (3 - 2 * t);
  // One panel's width, jamb to leading edge.
  const panelWidth = cur => cur.halfSpan + (cur.stack - cur.halfSpan) * ease(live[cur.id].open);

  // people: cinema-local [{x, z}], everyone who may need a way through.
  function update(dt, people = []) {
    if (!(dt > 0)) dt = 0;
    const list = people.filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.z));
    for (const cur of CURTAINS) {
      const c = live[cur.id];
      const sensed = list.some(p => {
        const dx = p.x - cur.x;
        return dx > -SENSE_X && dx < cur.senseEast && p.z > cur.z0 - .4 && p.z < cur.z1 + .4;
      });
      const safety = list.some(p => Math.abs(p.x - cur.x) < SAFE_X && p.z > cur.z0 && p.z < cur.z1);
      if (!c.want && c.open > 0 && safety) { c.reversals++; c.want = true; c.hold = 0; }   // never close on anyone
      if (sensed || safety) { c.want = true; c.hold = 0; }
      else if (c.want) { c.hold += dt; if (c.hold >= HOLD_S) c.want = false; }
      c.open = clamp01(c.open + (c.want ? 1 : -1) * dt / OPEN_S);
    }
  }
  // Half-width of the gap a body fits through (0 = drawn).
  function passHalf(id) {
    const cur = CURTAINS.find(c => c.id === id);
    return cur ? Math.max(0, cur.halfSpan - panelWidth(cur) - SHOULDER) : 0;
  }
  // Does the velvet stop a step (x0, z0) -> (x1, z1)?
  function blocked(x0, z0, x1, z1) {
    const zMid = (z0 + z1) / 2;
    return CURTAINS.some(cur => {
      const within = Math.abs(x1 - cur.x) < CLOTH_X && z1 > cur.z0 && z1 < cur.z1;
      const crosses = x0 !== x1 && (x0 - cur.x) * (x1 - cur.x) <= 0 && zMid >= cur.z0 && zMid <= cur.z1;
      if (!within && !crosses) return false;
      const pass = passHalf(cur.id), zCheck = within ? z1 : zMid;
      if (pass > .05 && Math.abs(zCheck - cur.zc) < pass) return false;
      // Never trap someone already near the jamb: allow stepping strictly outward or toward the center gap.
      if (!crosses && (Math.abs(x1 - cur.x) > Math.abs(x0 - cur.x) + 1e-6 ||
        pass > .05 && Math.abs(z1 - cur.zc) < Math.abs(z0 - cur.zc) - 1e-6)) return false;
      return true;
    });
  }
  // A saved game may wake up inside a curtain: it is already open then.
  function snapOpenAt(x, z) {
    for (const cur of CURTAINS)
      if (Math.abs(x - cur.x) < .9 && z > cur.z0 && z < cur.z1) Object.assign(live[cur.id], { open: 1, want: true, hold: 0 });
  }
  const state = () => Object.fromEntries(CURTAINS.map(c => [c.id, { ...live[c.id], passHalf: passHalf(c.id) }]));
  function reset(open = 0) {
    for (const c of Object.values(live)) Object.assign(c, { open: clamp01(open), want: open > 0, hold: 0, reversals: 0 });
  }

  // Where feet may stand inside the cinema east of the seats (x > 6.05).
  function walkable(x, z) {
    if (x <= W1 - R) return null;                                              // the main room decides
    if (x > DOOR - .55) return false;
    if (x >= W1 + .16 + R && x <= DOOR - .55 && Math.abs(z) <= VEST - R) return true;      // vestibule + curtain
    if (x >= W1 + .16 + R && x <= W2 - R && z >= -VEST + R && z <= BACK - R) return true;  // corridor
    return x < W1 + .16 + R && z >= OPEN_Z + R && z <= BACK - R;               // rear aisle curtain
  }

  const part = (x, y, z, w, h, d, color, glow = 0, more) => ({ x, y, z, w, h, d, color, glow, ...more });
  function floorParts() {
    const p = [];
    const add = (...a) => p.push(part(...a));
    // Floor: a deep carpet with two amber recessed runner strips down the corridor.
    // It stops at the hall door's brass threshold (x 11.72).
    add((W1 + DOOR - .25) / 2, .012, (NORTH + BACK) / 2, DOOR - W1 - .35, .024, BACK - NORTH - .1, C.carpet);
    for (const x of [W1 + .42, W2 - .26]) add(x, .03, (-VEST + BACK) / 2 + .2, .05, .012, BACK + VEST - .8, C.amber, 1);
    for (const z of [-1.2, 0, 1.2]) add(W2 + 1.2, .03, z, 1.6, .012, .05, C.amber, .8);
    return p;
  }
  function staticParts() {
    const p = [];
    const add = (...a) => p.push(part(...a));
    // Walls: velvet panels over walnut wainscot on every corridor face.
    for (const [x, z0, z1, f] of [[W1 + .17, -VEST, OPEN_Z, 1], [W2 - .01, VEST, BACK, -1]]) {
      add(x + f * .015, .6, (z0 + z1) / 2, .03, 1.2, z1 - z0, C.walnut);
      add(x + f * .02, 1.215, (z0 + z1) / 2, .04, .06, z1 - z0 - .03, C.brass, .3);
      add(x + f * .01, 2.65, (z0 + z1) / 2, .02, 2.85, z1 - z0, C.velvet);
      for (let z = z0 + .5; z < z1 - .3; z += .8) add(x + f * .02, 2.65, z, .03, 2.8, .04, C.velvetHi);
    }
    // The main room's face of the corridor wall: velvet drapes, a brass rail, an EXIT sign.
    add(W1 - .005, 2.5, (NORTH + OPEN_Z) / 2, .01, 4.9, OPEN_Z - NORTH, '#35212d');
    for (let z = NORTH + .4; z < OPEN_Z - .2; z += .55) add(W1 - .02, 2.45, z, .03, 4.7, .16, C.velvet);
    add(W1 - .04, 4.82, (NORTH + OPEN_Z) / 2, .05, .06, OPEN_Z - NORTH, C.brass, .3);
    add(W1 - .03, 1.0, (NORTH + OPEN_Z) / 2, .04, .05, OPEN_Z - NORTH, C.walnutHi);
    add(W1 - .03, 4.32, (OPEN_Z + BACK) / 2, .06, .2, .7, '#1f3a24', 0);
    add(W1 - .068, 4.32, (OPEN_Z + BACK) / 2, .01, .12, .56, '#5cf08a', 1);
    // The curtains' brass tracks; the velvet itself moves (drawCurtains).
    for (const { x, z0, z1, zc, h } of CURTAINS) add(x, h + .07, zc, .14, .1, z1 - z0 + .1, C.brass, .35);
    // Vestibule: walnut walls, a coat hook rail, a small brass bench.
    for (const f of [-1, 1]) {
      add((W2 + DOOR) / 2, 1.5, f * (VEST - .02), DOOR - W2 - .1, 3, .03, C.walnutHi);
      add((W2 + DOOR) / 2, 1.6, f * (VEST - .06), DOOR - W2 - .3, .06, .05, C.brass, .3);
    }
    // Projector booth: its window onto the corridor glows warm.
    add(8.1, 1.95, -VEST + .02, 1.7, 1.0, .04, C.walnut);
    add(8.1, 1.95, -VEST + .05, 1.5, .82, .02, '#ffcf86', 1);
    add(8.1, 1.95, -VEST + .07, .04, .82, .02, C.walnut);
    add(8.1, 1.38, -VEST + .12, 1.8, .05, .2, C.brass, .3);
    // Ceiling: dark, with tiny recessed downlights.
    add((W1 + DOOR) / 2, CEIL - .01, (-VEST + BACK) / 2, DOOR - W1 - .2, .02, BACK + VEST - .2, C.ceiling);
    for (const [x, z] of [[8.1, -1], [8.1, 1], [8.1, 3], [8.1, 5], [10.8, -.9], [10.8, .9]]) {
      add(x, CEIL - .04, z, .12, .028, .12, C.glow, 1);
      add(x, CEIL - .027, z, .2, .014, .2, C.brass, .2);
    }
    // Brass wall sconces at y 2.2.
    for (const [x, z, f] of [[W1 + .2, -.6, 1], [W1 + .2, 3.2, 1], [W2 - .04, 3.7, -1], [W2 - .04, 5.3, -1]]) {
      add(x + f * .03, 2.2, z, .06, .32, .14, C.brass, .35);
      add(x + f * .1, 2.28, z, .12, .2, .12, C.glow, 1);
    }
    // Poster frames (the art is painted on top): backlit brass light boxes.
    for (const [x, z, f] of POSTERS) {
      add(x + f * .03, 1.85, z, .05, 1.3, .92, C.walnut);
      add(x + f * .06, 1.85, z, .02, 1.2, .82, C.brassHi, .5);
    }
    return p;
  }
  const POSTERS = Object.freeze([[W1 + .2, .45, 1], [W1 + .2, 2.55, 1], [W2 - .03, 2.85, -1], [W2 - .03, 4.55, -1]]
    .map(Object.freeze));
  const ART = Object.freeze([
    ['星河夜航', 'STARLIGHT VOYAGE', ['#0b1540', '#2a3f8a', '#f6d58e']],
    ['团子历险记', 'TUANZI\'S ADVENTURE', ['#3a1a10', '#c8572d', '#ffe2a1']],
    ['风车下的夏天', 'SUMMER BY THE WINDMILL', ['#1c3a2a', '#7fb26a', '#fff3c4']],
    ['光庭奇遇', 'THE COURT OF LIGHT', ['#2a1438', '#8a4fa8', '#ffd76a']],
  ]);
  function paintPoster([title, english, [a, b, c]]) {
    return paint(192, 272, (x, w, h) => {
      const g = x.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, a); g.addColorStop(.7, b); g.addColorStop(1, a);
      x.fillStyle = g; x.fillRect(0, 0, w, h);
      x.fillStyle = c; x.beginPath(); x.arc(w / 2, 92, 38, 0, 7); x.fill();
      x.fillStyle = 'rgba(255,255,255,.75)';
      for (let i = 0; i < 18; i++) x.fillRect((i * 53) % w, 12 + (i * 37) % 120, 2, 2);
      x.strokeStyle = '#d9ad62'; x.lineWidth = 5; x.strokeRect(5, 5, w - 10, h - 10);
      x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#f6d58e';
      x.font = 'bold 28px "PingFang SC","Songti SC",serif'; x.fillText(title, w / 2, 196, w - 24);
      x.fillStyle = '#e8c27a'; x.font = 'bold 10px "Trebuchet MS",sans-serif'; x.fillText(english, w / 2, 230, w - 20);
    });
  }

  // Two panels per curtain, gathered towards the jambs: the same folds at any
  // opening, only narrower and deeper. 34 boxes for both curtains.
  function drawCurtains() {
    for (const cur of CURTAINS) {
      const n = cur.pleatsPerSide, gap = ease(live[cur.id].open);
      const width = panelWidth(cur) - JAMB, pitch = width / n, ripple = .04 + .025 * gap;
      for (const s of [-1, 1]) {
        const jamb = cur.zc + s * (cur.halfSpan - JAMB);        // folds run from here to the middle
        for (let k = 0; k < n; k++) {
          const odd = k % 2, lap = k ? .01 : 0;                 // each fold tucks under the one before
          box(cur.x + (odd ? ripple : -ripple), cur.h / 2 + .015, jamb - s * (pitch * (k + .5) - lap / 2),
            2 * ripple + .004, cur.h - .03, pitch + lap, odd ? C.velvet : C.velvetHi);
          if (!odd) box(cur.x, cur.h - .008, jamb - s * pitch * (k + 1), 4 * ripple + .04, .05, .05, C.brassHi, .35);
        }
        box(cur.x, cur.h / 2, jamb - s * (width - .015), 4 * ripple + .02, cur.h - .08, .03, C.brass, .25);   // gold hem
      }
    }
  }

  let scenery, posters;
  const cache = () => scenery ||= typeof mediaRooms !== 'undefined' ? mediaRooms.sceneryCache() : null;
  // The whole foyer, in the cinema's frame (drawRoom's 'cinema-east' slot, or from
  // the hall through the open door). Walls go with 'cinema-east', the low ceiling
  // with 'cinema-ceil'.
  function drawFoyer() {
    const run = cache();
    if (!run || typeof box !== 'function') return;
    const grp = (name, fn) => typeof inGroup === 'function' ? inGroup(name, fn) : fn();
    grp('cinema-floor', () => { run('foyer-floor', floorParts); });
    grp('cinema-east', () => {
      run('foyer', staticParts);
      for (const [x, y, z, w, h, d] of WALLS.slice(0, 4)) box(x, y, z, w, h, d, C.walnut);
      drawCurtains();
      if (typeof paint === 'function' && typeof draw === 'function' && typeof QUAD !== 'undefined') {
        posters ||= ART.map(paintPoster);
        POSTERS.forEach(([x, z, f], i) => draw(QUAD, chain(translate(x + f * .086, 1.85, z), rotY(f * Math.PI / 2),
          scale(.76, 1.08, 1)), null, posters[i], 1));
      }
    });
    if (typeof roofShown !== 'function' || roofShown('cinema-ceil')) grp('cinema-ceil', () => {
      box(...WALLS[4], '#24121a');
      box(...CEILING, C.ceiling);
    });
  }
  // Seen from the hall: the vestibule and the curtain beyond, on the cinema floor.
  function drawFromHall() {
    if (typeof box !== 'function') return;
    const grp = (name, fn) => typeof inGroup === 'function' ? inGroup(name, fn) : fn();
    grp('cinema-floor', () => box((W2 + DOOR) / 2 - .3, -.1, 0, DOOR - W2 + .6, .2, 2 * VEST + .3, C.floor));
    drawFoyer();
  }
  const stats = () => ({ walls: WALLS.length, parts: floorParts().length + staticParts().length, posters: POSTERS.length });

  return Object.freeze({ W1, W2, DOOR, VEST, BACK, NORTH, OPEN_Z, CEIL, WALLS, CEILING, POSTERS, CURTAINS,
    walkable, update, passHalf, blocked, snapOpenAt, state, reset, draw: drawFoyer, drawFromHall, parts: () => [...floorParts(), ...staticParts()], stats });
})();
