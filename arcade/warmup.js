'use strict';
// Progressive start-up warm-up. The first frame draws only the sky, the hall and the kid;
// every later frame builds one more slice, so no frame has to build the whole world:
//   W1  each wing on screen, one per frame (the game room: room, then cabinets 6 and 12)
//   O1  the town's batches, the apron, the skirt and shadow programs
//       -> core(): the opening may open its doors (the town shows through the glass door)
//   O2  the outdoor zones, nearest the door first, then the game signboards
// Collision, height, prompts and picking never depend on built meshes. Whoever is about to
// see the outdoors up close gets flush(): everything left is built at once.
// Without begin() (bare VMs, fixtures) everything reports ready and draws as before.
const houseWarm = (() => {
  const SPARE_MS = 6, FAST_SPARE_MS = 16, FAST_Z = 12, FLUSH_Z = 17.5, FAST_SLICES = 3, GAME_ROOM = '游戏室';
  const CABINETS = [0, 6, Infinity];           // game room slices: how many cabinets show
  const released = new Set();
  let begun = false, done = false, wingsDone = false, outdoorDone = false, flushing = false;
  let steps = 0, cabinetStage = 0, o1 = null, o2 = null, zoneSteps = null;
  const perf = { frames: 0, firstFrameMs: null, worstFrameMs: 0, frameMs: [], slices: [],
    coreAtMs: null, doneAtMs: null, flushed: null };
  const now = () => typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();

  function begin() {
    if (begun) return;
    begun = true;
  }

  // World position of the kid; null inside a photo album (its coordinates are its own).
  function position() {
    if (typeof kid === 'undefined' || typeof inRoom === 'function' && inRoom()) return null;
    const a = typeof currentArea === 'function' ? currentArea() : null;
    return { x: kid.x + (a ? a.x : 0), z: kid.z + (a ? a.z : 0) };
  }
  const doorWanted = () => typeof houseEntry !== 'undefined' && !!houseEntry.state().want;

  function timed(name, fn) {
    const t0 = now();
    // A failed slice never holds the house back: the normal draw builds lazily, as before.
    try { fn(); } catch (error) { console.error(`[warmup] ${name} failed:`, error); }
    perf.slices.push({ name, ms: now() - t0 });
  }

  // W1. The release itself is free; this frame's own draw then builds the wing.
  function releaseWing() {
    const shown = typeof visibleWings === 'function' ? visibleWings() : [];
    const name = shown.find(n => !released.has(n));
    if (name === undefined) { wingsDone = true; return false; }
    if (name === GAME_ROOM && cabinetStage < CABINETS.length - 1) {
      // The first release shows the room alone; the following ones add cabinets.
      if (released.has(name + ':room')) cabinetStage++;
      else released.add(name + ':room');
      if (cabinetStage === CABINETS.length - 1) released.add(name);
    } else released.add(name);
    perf.slices.push({ name: 'wing ' + name, ms: 0 });
    return true;
  }

  // Compile the skirt and shadow programs and draw them once, into one pixel.
  function warmOutdoorPrograms() {
    if (typeof beginOutdoor !== 'function' || typeof gl.scissor !== 'function') return;
    const view = typeof projection !== 'undefined' && projection ? projection : translate(0, 0, 0);
    const hour = typeof houseSky !== 'undefined' && houseSky.hourNow ? houseSky.hourNow() : 12;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 1, 1);
    try { if (beginOutdoor(view, hour)) endOutdoor(view, hour); }
    finally { gl.disable(gl.SCISSOR_TEST); }
  }

  const named = (label, list) => list.map((run, i) => ({ name: `${label} ${i + 1}`, run }));
  function planOutdoor() {
    const zones = typeof houseTownZones !== 'undefined' ? houseTownZones.warmSteps() : { apron: [], zones: [] };
    zoneSteps = zones.zones;
    o1 = [...named('town', typeof houseTown !== 'undefined' ? houseTown.warmSteps() : []),
      ...named('apron', zones.apron), { name: 'fx', run: warmOutdoorPrograms }];
  }

  // Run the next slice. Returns 'wing' when the frame must draw before the next one.
  function next() {
    if (!wingsDone && releaseWing()) return 'wing';
    if (!outdoorDone) {
      if (!o1) planOutdoor();
      const slice = o1.shift();
      if (slice) timed(slice.name, slice.run);
      if (!o1.length) { outdoorDone = true; perf.coreAtMs = now(); }
      return 'slice';
    }
    o2 ??= [...named('zone', zoneSteps || []),
      ...named('games', typeof houseTownGames !== 'undefined' ? houseTownGames.warmSteps() : []),
      ...named('xmas', typeof houseChristmas !== 'undefined' ? houseChristmas.warmSteps() : [])];
    const slice = o2.shift();
    if (slice) timed(slice.name, slice.run);
    if (!o2.length) { done = true; perf.doneAtMs = now(); }
    return 'slice';
  }

  // Build everything that is left, now (walking out, teleporting, a saved spawn outdoors).
  function flush(reason = 'flush') {
    if (!begun || done || flushing) return;
    flushing = true;
    perf.flushed = reason;
    wingsDone = true;
    try { while (!done) next(); }
    finally { flushing = false; }
  }

  // Draw what a slice uploaded once, before the frame's clear (room.js primeBuffers).
  function primed(fn) {
    if (typeof collectUploads !== 'function') return fn();
    primeBuffers(collectUploads(fn));
  }

  // Called by room.js loop() before the clear. One slice a frame; a second while the frame
  // is still young. South of z = 12 (the lobby spawn is z = 15) the frame may be older, and
  // a third fits: by z = 17.5 there should be nothing left for flush().
  function step(frameStartMs = now()) {
    if (!begun || done || typeof playing !== 'undefined' && playing) return;
    const at = position();
    if (at && at.z > FLUSH_Z || doorWanted()) return primed(() => flush(at && at.z > FLUSH_Z ? 'outdoors' : 'door'));
    if (!steps++) return;                                       // F1: sky, hall and kid
    primed(() => {
      const fast = !!at && at.z > FAST_Z, most = fast ? FAST_SLICES : 2, spare = fast ? FAST_SPARE_MS : SPARE_MS;
      for (let ran = 0; ran < most && !done; ran++) {
        if (ran && now() - frameStartMs >= spare) break;
        if (next() === 'wing') break;
      }
    });
  }

  // room.js reports each frame's CPU time.
  function frameDone(ms) {
    if (!begun) return;
    perf.frames++;
    if (perf.frames === 1) perf.firstFrameMs = ms;
    else if (perf.doneAtMs === null || now() - perf.doneAtMs < 100) {
      perf.frameMs.push(ms);
      perf.worstFrameMs = Math.max(perf.worstFrameMs, ms);
    }
  }

  const core = () => !begun || wingsDone && outdoorDone;
  // May the town be drawn? (x, z): the kid in world metres.
  function outdoor(x, z) {
    if (begun && !outdoorDone && z > FLUSH_Z) flush('outdoors');
    return !begun || outdoorDone;
  }
  const wing = name => !begun || wingsDone || released.has(name) || released.has(name + ':room');
  const cabinets = total => !begun || wingsDone || released.has(GAME_ROOM) ? total : Math.min(total, CABINETS[cabinetStage]);
  const games = () => !begun || done;
  const deferring = () => begun && !done;
  const stats = () => ({ begun, done, core: core(), ...perf,
    frameMs: perf.frameMs.slice(), slices: perf.slices.map(s => ({ ...s })) });

  return Object.freeze({ begin, step, core, outdoor, wing, cabinets, games, deferring, flush, frameDone, stats });
})();
if (typeof window !== 'undefined') {
  window.houseWarm = houseWarm;
  Object.defineProperty(window, 'houseStartupPerf', { configurable: true, get: () => houseWarm.stats() });
}
