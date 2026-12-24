'use strict';
// The multi-wing manor: the one walkable-surface model of the hall.
// Classic script, pure logic: no DOM, no GL, no storage, no timers. Safe in a bare
// Node vm. Hall-local metres (the hall is the world origin).
//
//   level 0 (1F, y 0)    rotunda, south foyer, west / east wings, north passage and
//                        garden vestibule, the threshold of the automatic glass
//                        door, the stone-step ramp (y 0 .. -1.2) and the storybook
//                        town on the lawn (y -1.2)
//   level 1 (2F, y 5.4)  mezzanine round the void, library, sunset terrace, north
//                        bridge and landing, NW / NE wings
//   stairs               two oak flights |x| 4.5..7, z -10 (foot, y 0) .. -19
//                        (top, y 5.4). Both levels share them; on a flight the level
//                        is y > Y2 / 2. Handrails close their sides: a flight is only
//                        entered at its foot or from the landing at its top.
// Overlapping floors make height(x, z) ambiguous, so every query carries a level.
const houseLevels = (() => {
  const Y2 = 5.4, GROUND_Y = -1.2, HALL_TOP = 10.8, ROOF_Y = 10.9, LIFT = 3.0;
  const MAX_STEP = .6, R = .45;                       // a stride's rise; the kid's half width
  const STAIR = Object.freeze({ x0: 4.5, x1: 7.0, zFoot: -10, zTop: -19, walk0: 4.95, walk1: 6.55 });
  const BALCONY = Object.freeze({ x0: 6.6, x1: 10, z0: -11, z1: 11 });
  const BRIDGE_N = Object.freeze({ z0: -19, z1: -11 }), BRIDGE_S = Object.freeze({ z0: 18, z1: 21 });
  const RAMP = Object.freeze({ z0: 21.2, z1: 23.9, half: 2.0, walk: 1.55 });
  const TOWN = Object.freeze({ half: 54, z0: 21, z1: 96, lawn: 22.32 });
  const DOOR = Object.freeze({ z: 21, half: 2, height: 3.1, z0: 20.45, z1: 21.55 });
  const PLANT_ROWS = Object.freeze([]);             // the manor has no planter rows
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const finite = v => typeof v === 'number' && Number.isFinite(v);

  // ---------------------------------------------------------------- surfaces
  const stairT = z => clamp((STAIR.zFoot - z) / (STAIR.zFoot - STAIR.zTop), 0, 1);
  const stairY = z => Y2 * stairT(z);
  // The flight's whole footprint (stringers and rails included) and its walk band.
  const onStair = (x, z) => Math.abs(x) >= STAIR.x0 && Math.abs(x) <= STAIR.x1 && z >= STAIR.zTop && z <= STAIR.zFoot;
  const onFlight = (x, z) => Math.abs(x) >= STAIR.walk0 && Math.abs(x) <= STAIR.walk1 && z >= STAIR.zTop && z <= STAIR.zFoot;
  const outdoor = (x, z) => z > 21.5;

  // Ground height under (x, z) on a level. Off the walkable surfaces it still
  // answers the nearest sensible floor, so avatars and props never float.
  function floorY(x, z, level = 0) {
    if (!finite(x) || !finite(z)) return 0;
    if (onStair(x, z)) return stairY(z);
    if (level === 1) return Y2;
    if (z <= RAMP.z0) return 0;
    if (Math.abs(x) <= RAMP.half && z < RAMP.z1) return GROUND_Y * (z - RAMP.z0) / (RAMP.z1 - RAMP.z0);
    if (z >= RAMP.z1 && typeof houseTownZones !== 'undefined' && typeof houseTownZones.elevation === 'function') {
      const zy = houseTownZones.elevation(x, z);
      if (typeof zy === 'number' && Number.isFinite(zy)) return zy;
    }
    return Math.abs(x) > 7.42 || z > 21.42 ? GROUND_Y : 0;
  }

  // ---------------------------------------------------------------- where feet may stand
  // Each storey is a union of rectangles [x0, x1, z0, z1]. The kid's width is
  // taken off the union's outline, never off single rectangles, so seams are open.
  const FLOOR1 = [[-10, 10, -11, 11], [-6.5, 6.5, 11, 21], [-18, -10, -8, 1], [10, 18, -8, 1],
    [-4.5, 4.5, -19, -11], [-7, 7, -23, -19]];
  const FLOOR2 = [[-10, 10, -11, -8], [-10, 10, 8, 11], [-10, -6.6, -8, 8], [6.6, 10, -8, 8],
    [-6.5, 6.5, 11, 18], [-6.5, 6.5, 18, 21], [-3, 3, -19, -11], [-7, 7, -23, -19],
    [-15, -7, -23, -19], [7, 15, -23, -19],
    [-7, -4.5, -19, -18.5], [4.5, 7, -19, -18.5]];       // where each flight lands
  const RING = Array.from({ length: 8 }, (_, k) => [R * Math.cos(k * Math.PI / 4), R * Math.sin(k * Math.PI / 4)]);
  const within = (rects, x, z) => rects.some(([x0, x1, z0, z1]) =>
    x >= x0 - 1e-9 && x <= x1 + 1e-9 && z >= z0 - 1e-9 && z <= z1 + 1e-9);
  const roomy = (rects, x, z) => within(rects, x, z) && RING.every(([dx, dz]) => within(rects, x + dx, z + dz));
  // 1F: minus the stair block (flights, rails and the bookcases under them). The
  // flight's own band stays open at its foot.
  function hall1F(x, z) {
    if (z > DOOR.z0) return false;
    if (x >= 5.56 && z >= 17.55 && z <= 20.25) return false; // 1F foyer east-wall Hi-Fi console
    const ax = Math.abs(x);
    if (ax >= STAIR.x0 - R && ax <= STAIR.x1 + R && z >= STAIR.zTop - R && z <= STAIR.zFoot + R)
      return ax >= STAIR.walk0 && ax <= STAIR.walk1 && z > STAIR.zFoot;
    return roomy(FLOOR1, x, z);
  }
  // 2F: the landings at the tops of the flights stay open; a flight itself is
  // only walked through onFlight().
  const hall2F = (x, z) => !onStair(x, z) && z <= 20.55 && roomy(FLOOR2, x, z);
  // The glass door's gap (entry-door.js); without it the doorway stays shut.
  const doorHalf = () => typeof houseEntry !== 'undefined' && houseEntry.passHalf ? houseEntry.passHalf() : 0;
  const townBlocks = (x, z) => (typeof houseTown !== 'undefined' && typeof houseTown.blocks === 'function' && houseTown.blocks(x, z))
    || (typeof houseTownZones !== 'undefined' && typeof houseTownZones.blocks === 'function' && houseTownZones.blocks(x, z, R))
    || (typeof houseTownGames !== 'undefined' && houseTownGames.blocks(x, z, R));
  function outside(x, z) {
    if (z <= DOOR.z1) return Math.abs(x) < doorHalf();
    if (z < RAMP.z1 && Math.abs(x) <= RAMP.walk) return true;
    if (z < TOWN.lawn || z > TOWN.z1 || Math.abs(x) > TOWN.half) return false;
    if (z < RAMP.z1 && Math.abs(x) < RAMP.half + .8) return false;       // the step cheeks
    return !townBlocks(x, z);
  }
  function walkable(x, z, level = 0) {
    if (!finite(x) || !finite(z)) return false;
    if (onFlight(x, z)) return true;
    if (level === 1) return hall2F(x, z);
    return z > DOOR.z0 ? outside(x, z) : hall1F(x, z);
  }

  // One stride from a standing state {x, y, z, level}: the new state, or null.
  // The level only changes on a flight; elsewhere a too-high rise (a floor seen
  // from below, a ramp's side) stops the stride.
  function step(from, x, z) {
    const level = from && from.level === 1 ? 1 : 0;
    if (!walkable(x, z, level)) return null;
    const y = floorY(x, z, level), fromY = finite(from?.y) ? from.y : floorY(from?.x ?? x, from?.z ?? z, level);
    if (Math.abs(y - fromY) > MAX_STEP) return null;
    return { x, z, y, level: onStair(x, z) ? (y > Y2 / 2 ? 1 : 0) : level };
  }

  // The level a saved / restored spot stands on: the hinted level when it fits,
  // else 1F, else 2F, else null. Legacy saves (no level) land on 1F.
  function infer(x, z, hint) {
    if ((hint === 0 || hint === 1) && walkable(x, z, hint)) return levelAt(x, z, hint);
    if (walkable(x, z, 0)) return levelAt(x, z, 0);
    if (walkable(x, z, 1)) return levelAt(x, z, 1);
    return null;
  }
  const levelAt = (x, z, level) => onStair(x, z) ? (stairY(z) > Y2 / 2 ? 1 : 0) : level;
  // Keep a standing state honest after a teleport (travel, restore, relocation).
  function settle(state) {
    const level = infer(state.x, state.z, state.level);
    const lv = level === null ? 0 : level;
    return { level: lv, y: floorY(state.x, state.z, lv) };
  }

  // ---------------------------------------------------------------- click-to-walk routes
  // A tap on another floor never walks straight through it: the route climbs the
  // nearer flight, and on the mezzanine it goes round the void.
  function clear(a, b, level) {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / .25));
    for (let i = 1; i <= n; i++) {
      const x = a.x + (b.x - a.x) * i / n, z = a.z + (b.z - a.z) * i / n;
      if (!walkable(x, z, level) || onStair(x, z)) return false;
    }
    return true;
  }
  const both = list => list.flatMap(([x, z]) => x ? [[-x, z], [x, z]] : [[x, z]]);
  const NODES = Object.freeze({
    0: both([[0, 20], [0, 14], [0, 8], [0, 0], [0, -8], [0, -15], [0, -21], [9, 9], [9, -3.5], [14, -3.5], [17, -3.5],
      [14, -7], [6, -21], [5.75, -9], [0, 19.5], [0, 21.8], [0, 24.4]]),
    1: both([[0, -21], [5.75, -21], [11, -21], [14, -21], [0, -15], [0, -9.2], [8.3, -9.2], [8.3, -3.5], [8.3, 9],
      [0, 9.5], [0, 12], [3.8, 12], [3.8, 17], [0, 17], [0, 19.5]]),
  });
  // First point to head for on one level (Dijkstra over a few corners), or null.
  function routeOnLevel(from, to, level) {
    if (clear(from, to, level)) return to;
    const pts = [from, ...NODES[level].map(([x, z]) => ({ x, z })), to];
    const dist = pts.map(() => Infinity), prev = pts.map(() => -1), done = pts.map(() => false);
    dist[0] = 0;
    for (;;) {
      let u = -1;
      for (let i = 0; i < pts.length; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
      if (u < 0 || u === pts.length - 1) break;
      done[u] = true;
      for (let v = 1; v < pts.length; v++) {
        if (done[v]) continue;
        const d = dist[u] + Math.hypot(pts[v].x - pts[u].x, pts[v].z - pts[u].z);
        if (d < dist[v] && clear(pts[u], pts[v], level)) { dist[v] = d; prev[v] = u; }
      }
    }
    let v = pts.length - 1;
    if (prev[v] < 0) return null;
    while (prev[v] > 0) v = prev[v];
    return pts[v];
  }
  // Next point for the kid {x, z, level} walking to dest {x, z, level?}.
  function waypoint(kid, dest) {
    if (!dest || (dest.level !== 0 && dest.level !== 1)) return dest;
    const lv = kid.level === 1 ? 1 : 0, side = (kid.x || dest.x) < 0 ? -1 : 1, fx = side * 5.75;
    if (onFlight(kid.x, kid.z)) {
      if (onFlight(dest.x, dest.z) && Math.sign(dest.x) === side) return dest;
      return dest.level === 1 ? { x: fx, z: STAIR.zTop - .8 } : { x: fx, z: STAIR.zFoot + .6 };
    }
    if (dest.level === lv) {
      if (lv === 0 && (kid.z < DOOR.z) !== (dest.z < DOOR.z)) {
        const approach = kid.z < DOOR.z ? { x: 0, z: 19.5 } : { x: 0, z: 24.4 };
        const nearDoor = Math.abs(kid.x) < 1.3 && (kid.z < DOOR.z ? kid.z >= 19.0 : kid.z <= 24.6);
        if (!nearDoor) return routeOnLevel(kid, approach, 0) || approach;
        return { x: 0, z: kid.z < DOOR.z ? 21.8 : 19.5 };
      }
      return routeOnLevel(kid, dest, lv) || dest;
    }
    const entry = lv === 0 ? { x: fx, z: STAIR.zFoot + .6 } : { x: fx, z: STAIR.zTop - .65 };
    const aligned = Math.abs(kid.x - fx) < .35 &&
      (lv === 0 ? (kid.z <= entry.z + .15 && kid.z > STAIR.zFoot) : (kid.z >= entry.z - .15 && kid.z < STAIR.zTop));
    if (aligned)
      return lv === 0 ? { x: fx, z: STAIR.zFoot - .5 } : { x: fx, z: STAIR.zTop + .5 };
    return routeOnLevel(kid, entry, lv) || entry;
  }

  return Object.freeze({
    Y2, GROUND_Y, HALL_TOP, ROOF_Y, LIFT, MAX_STEP, STAIR, BALCONY, BRIDGE_N, BRIDGE_S, RAMP, TOWN, DOOR, PLANT_ROWS,
    floorY, stairY, onStair, onFlight, outdoor, walkable, step, infer, settle, waypoint, routeOnLevel,
  });
})();
