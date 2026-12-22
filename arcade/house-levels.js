'use strict';
// 小屋 2.0 「七色光庭 · 回廊」: the one walkable-surface model of the hall.
// Classic script, pure logic: no DOM, no GL, no storage, no timers. Safe in a bare
// Node vm. Hall-local metres (the hall is the world origin).
//
//   level 0 (1F, y 0)    the hall floor, the twin stair feet, the threshold of the
//                        automatic glass door, the stone-step ramp (y 0 .. -1.2) and
//                        the storybook town on the lawn (y -1.2)
//   level 1 (2F, y 5.4)  the 回廊 balcony ring |x| 4.6..7, the north bridge
//                        (z -23..-18.8) and the south bridge (z 18..21)
//   stairs               two oak flights |x| 2.7..4.5, z -9.2 (foot, y 0) .. -18.8
//                        (top, y 5.4). Both levels share them; on a flight the level
//                        is y > Y2 / 2. Handrails close their sides: a flight is only
//                        entered at its foot or from the landing at its top.
// Overlapping floors make height(x, z) ambiguous, so every query carries a level.
const houseLevels = (() => {
  const Y2 = 5.4, GROUND_Y = -1.2, HALL_TOP = 10.8, ROOF_Y = 10.9, LIFT = 3.0;
  const MAX_STEP = .6, R = .45;                       // a stride's rise; the kid's half width
  const STAIR = Object.freeze({ x0: 2.7, x1: 4.5, zFoot: -9.2, zTop: -18.8, walk0: 3.15, walk1: 4.05 });
  const BALCONY = Object.freeze({ x0: 4.6, x1: 7.0, z0: -23, z1: 21 });
  const BRIDGE_N = Object.freeze({ z0: -23, z1: -18.8 }), BRIDGE_S = Object.freeze({ z0: 18, z1: 21 });
  const RAMP = Object.freeze({ z0: 21.2, z1: 23.9, half: 2.0, walk: 1.55 });
  const TOWN = Object.freeze({ half: 54, z0: 21, z1: 96, lawn: 22.32 });
  const DOOR = Object.freeze({ z: 21, half: 2, height: 3.1, z0: 20.45, z1: 21.55 });
  const PLANT_ROWS = Object.freeze([-21, -8, 6, 18]);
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
  const plants = (x, z) => PLANT_ROWS.some(row => Math.abs(z - row) < .85 && Math.abs(Math.abs(x) - 5.6) < .85);
  // 1F hall: the old interior, minus the stair block (flights, rails and the
  // under-stair bookshelves and nook). The flight's own band stays open at its foot.
  function hall1F(x, z) {
    if (plants(x, z) || Math.abs(x) > 6.45 || z < -22.45 || z > DOOR.z0) return false;
    if (x > 5.65 && z > 7.25 && z < 9.65) return false;                   // the Hi-Fi console (stereo.js)
    const ax = Math.abs(x);
    if (ax >= STAIR.x0 - R && z >= STAIR.zTop - R && z <= STAIR.zFoot + R)
      return ax >= STAIR.walk0 && ax <= STAIR.walk1 && z > STAIR.zFoot;
    return true;
  }
  // 2F: the balcony ring, both bridges and the landings at the tops of the flights.
  function hall2F(x, z) {
    const ax = Math.abs(x);
    if (ax > 6.45 || z < -22.45 || z > 20.45) return false;
    if (ax >= BALCONY.x0 + R) return true;
    if (z <= BRIDGE_N.z1 - R || z >= BRIDGE_S.z0 + R) return true;
    return ax >= STAIR.walk0 && ax <= STAIR.walk1 && z < BRIDGE_N.z1;
  }
  // The glass door's gap (entry-door.js); without it the doorway stays shut.
  const doorHalf = () => typeof houseEntry !== 'undefined' && houseEntry.passHalf ? houseEntry.passHalf() : 0;
  const townBlocks = (x, z) => (typeof houseTown !== 'undefined' && typeof houseTown.blocks === 'function' && houseTown.blocks(x, z))
    || (typeof houseTownZones !== 'undefined' && typeof houseTownZones.blocks === 'function' && houseTownZones.blocks(x, z, R));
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
  // nearer flight, and on the balcony ring it goes round by a bridge.
  function clear(a, b, level) {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / .25));
    for (let i = 1; i <= n; i++) {
      const x = a.x + (b.x - a.x) * i / n, z = a.z + (b.z - a.z) * i / n;
      if (!walkable(x, z, level) || onStair(x, z) && !onFlight(x, z)) return false;
    }
    return true;
  }
  const NODES = Object.freeze({
    0: [[-1.7, -8.6], [1.7, -8.6], [-1.7, -20.4], [1.7, -20.4], [-3.6, -8.6], [3.6, -8.6], [0, 19.5], [0, 21.8], [0, 24.4]],
    1: [[-5.75, -20.4], [5.75, -20.4], [-5.75, 19.4], [5.75, 19.4], [-3.6, -19.45], [3.6, -19.45], [0, -21]],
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
    const lv = kid.level === 1 ? 1 : 0, side = (kid.x || dest.x) < 0 ? -1 : 1, fx = side * 3.6;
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
    Y2, GROUND_Y, HALL_TOP, ROOF_Y, LIFT, MAX_STEP, STAIR, BALCONY, BRIDGE_N, BRIDGE_S, RAMP, TOWN, DOOR,
    floorY, stairY, onStair, onFlight, outdoor, walkable, step, infer, settle, waypoint, routeOnLevel,
  });
})();
