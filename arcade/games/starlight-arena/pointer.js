/* Mouse capture. Browsers lock the canvas; the Mac app owns the lock and forwards raw input through the room.
   Without either, drag to look and Enter to fire. */
(() => {
  'use strict';
  const GAME = 'starlight-arena';

  // on: { move(dx,dy), button(b,down), wheel(d), lock(locked), allowLock() }
  function create(canvas, on) {
    let mode = 'browser', soft = false, locked = false, unlockedAt = -1e9, dragging = false, failures = 0, wheelSum = 0;
    const held = new Set();
    const framed = () => window.parent && window.parent !== window;
    const post = want => { if (framed()) window.parent.postMessage({ v: 1, type: 'pointer', game: GAME, want }, '*'); };
    const button = (b, down) => {
      if (down === held.has(b)) return;
      if (down) held.add(b); else held.delete(b);
      on.button(b, down);
    };
    const releaseAll = () => { for (const b of [...held]) button(b, false); dragging = false; };
    function setLocked(value) {
      if (value === locked) return;
      locked = value;
      if (!value) { unlockedAt = performance.now(); releaseAll(); }
      on.lock(value);
    }
    const fallback = () => { mode = 'drag'; setLocked(true); };
    function refused(error) {
      // A click too soon after Esc is refused: the next click works. Only a missing API means drag mode.
      if (performance.now() - unlockedAt < 1600) return;
      if (error?.name === 'NotSupportedError' || (!soft && ++failures >= 3)) fallback();
    }
    function lockBrowser() {
      if (typeof canvas.requestPointerLock !== 'function') return fallback();
      const plain = () => { try { canvas.requestPointerLock()?.catch?.(refused); } catch (e) { refused(e); } };
      try { canvas.requestPointerLock({ unadjustedMovement: true })?.catch?.(plain); } catch { plain(); }
    }
    // `gentle`: asked from a key the browser may not count as a gesture, so a refusal is not held against it.
    function request(gentle = false) {
      soft = gentle;
      if (mode === 'native') post(true);
      else if (mode === 'drag') setLocked(true);
      else lockBrowser();
    }
    function release() {
      if (mode === 'native') post(false);
      else if (mode === 'browser' && document.pointerLockElement) document.exitPointerLock?.();
      setLocked(false);
    }
    // Messages from the room. The caller has already checked they come from the parent window.
    function message(data) {
      if (data.type === 'pointer_state') {
        if (data.mode === 'native') { mode = 'native'; setLocked(!!data.locked); }
        else if (mode === 'native') mode = 'browser';
      } else if (mode !== 'native' || !locked) return;
      else if (data.type === 'pointer_move') on.move(+data.dx || 0, +data.dy || 0);
      else if (data.type === 'pointer_button' && [0, 1, 2].includes(data.b)) button(data.b, !!data.down);
      else if (data.type === 'pointer_wheel' && data.d) on.wheel(Math.sign(data.d));
    }

    document.addEventListener('pointerlockchange', () => {
      if (mode !== 'browser') return;
      const now = document.pointerLockElement === canvas;
      if (now) failures = 0;
      setLocked(now);
    });
    document.addEventListener('pointerlockerror', () => refused());
    document.addEventListener('mousemove', e => {
      if (!locked || mode === 'native') return;
      if (mode === 'browser' || dragging) on.move(e.movementX || 0, e.movementY || 0);
    });
    canvas.addEventListener('mousedown', e => {
      e.preventDefault();
      window.focus?.();
      if (mode === 'native') { if (!locked && on.allowLock?.()) post(true); return; }
      if (!locked) return;
      // Drag mode: the left button looks around, Enter fires.
      if (mode === 'drag' && e.button === 0) dragging = true; else button(e.button, true);
    });
    window.addEventListener('mouseup', e => {
      if (mode === 'native') return;
      if (mode === 'drag' && e.button === 0) dragging = false; else button(e.button, false);
    });
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      if (!locked || mode === 'native') return;
      // One notch per mouse click or per 40 px of trackpad travel.
      wheelSum += e.deltaMode ? e.deltaY * 40 : e.deltaY;
      if (Math.abs(wheelSum) >= 40) { on.wheel(Math.sign(wheelSum)); wheelSum = 0; }
    }, { passive: false });
    window.addEventListener('contextmenu', e => e.preventDefault());

    return { request, release, releaseAll, message, button, query: () => post(false),
      get locked() { return locked; }, get mode() { return mode; }, get unlockedAt() { return unlockedAt; } };
  }

  globalThis.ArenaPointer = Object.freeze({ create });
})();
