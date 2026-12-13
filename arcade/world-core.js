'use strict';
// B0a world core: pure helpers shared by the renderer, the coming camera and the tests.
// Classic script, no DOM, no GL, no storage. Safe to run inside a bare Node vm.
//   houseCore.areaOffset / toWorld / toLocal  - area-local <-> world floor coordinates
//   houseCore.clock                            - the one wall clock (fixed time can be injected)
//   houseCore.rng / makeRng                    - seedable random source for decoration only
const houseCore = (() => {
  // ------------------------------------------------------------ coordinates
  // An area is any object with numeric x/z (house.js `hall` and `wings`).
  // null / undefined means the hall, which is the world origin.
  const ORIGIN = Object.freeze({ x: 0, z: 0 });
  function areaOffset(area) {
    if (area === null || area === undefined) return ORIGIN;
    const x = area.x, z = area.z;
    if (typeof x !== 'number' || typeof z !== 'number' || !isFinite(x) || !isFinite(z)) {
      throw new TypeError('areaOffset: area needs finite x and z');
    }
    return Object.freeze({ x, z });
  }
  const toWorld = (area, x, z) => {
    const o = areaOffset(area);
    return Object.freeze({ x: x + o.x, z: z + o.z });
  };
  const toLocal = (area, wx, wz) => {
    const o = areaOffset(area);
    return Object.freeze({ x: wx - o.x, z: wz - o.z });
  };

  // ------------------------------------------------------------ clock
  // Priority: setFixedTime(ms) > globalThis.__houseClock (ms number, Date, or a
  // function returning either) > the real `new Date()`. Always returns a fresh Date.
  let fixedMs = null;
  const asMs = v => {
    if (v instanceof Date) v = v.getTime();
    return typeof v === 'number' && isFinite(v) ? v : null;
  };
  function injected() {
    const hook = typeof globalThis !== 'undefined' ? globalThis.__houseClock : undefined;
    if (hook === undefined || hook === null) return null;
    try { return asMs(typeof hook === 'function' ? hook() : hook); } catch { return null; }
  }
  const clock = Object.freeze({
    now() {
      const ms = fixedMs !== null ? fixedMs : injected();
      return ms === null ? new Date() : new Date(ms);
    },
    hours() { return clock.now().getHours(); },
    setFixedTime(ms) {
      if (ms === null || ms === undefined) { fixedMs = null; return; }
      const v = asMs(ms);
      if (v === null) throw new TypeError('setFixedTime: finite ms, Date or null');
      fixedMs = v;
    },
    isFixed() { return fixedMs !== null || injected() !== null; },
  });

  // ------------------------------------------------------------ decoration rng
  // mulberry32. Gameplay keeps the browser's own random; this is for looks only.
  function makeRng(seed) {
    let s = (Number(seed) >>> 0) || 0x9e3779b9;
    const next = () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return Object.freeze({
      next,
      range: (lo, hi) => lo + (hi - lo) * next(),
      int: n => Math.floor(next() * n),
    });
  }
  let shared = makeRng(0x5eed);
  const rng = Object.freeze({
    next: () => shared.next(),
    range: (lo, hi) => shared.range(lo, hi),
    int: n => shared.int(n),
    seed: s => { shared = makeRng(s); },
  });

  return Object.freeze({ areaOffset, toWorld, toLocal, clock, rng, makeRng });
})();
