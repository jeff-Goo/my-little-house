// Offline CDP integration check: a video item in the photo viewer and slideshow.
// All data is synthetic; only primitives cross CDP (never blobs or elements).
export async function videoCheck({ run, check, wait, shot }) {
  const ITEM = 'albums[place].photos[2]';
  await check("video fixture at expected position",`(() => {
    if ('__movie' in window) throw new Error('window.__movie already in use');
    window.__movie = {
      old: ${ITEM}.blob,
      until: (fn, ms, msg) => new Promise((ok, fail) => {
        const t0 = performance.now();
        const tick = () => {
          let v = false; try { v = fn(); } catch (e) {}
          if (v) ok(performance.now() - t0);
          else if (performance.now() - t0 > ms) fail(new Error(msg));
          else setTimeout(tick, 25);
        };
        tick();
      }),
      seen: e => !!e && !e.hidden && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0,
    };
    return shown === 0 && place === 1 && ${ITEM}.video === true;
  })()`);
  try {
    // 1) Record a colorful ~1s VP8 WebM from a detached canvas. No devices, no audio.
    await check('webm recorded', `(async () => {
      const mime = 'video/webm;codecs=vp8';
      if (!MediaRecorder.isTypeSupported(mime)) throw new Error('VP8 recording unsupported');
      const c = document.createElement('canvas'); c.width = 160; c.height = 90;
      const g = c.getContext('2d'), stream = c.captureStream(30), parts = [];
      let f = 0, timer = 0;
      const draw = () => {
        g.fillStyle = 'hsl(' + (180 + f * 2) % 360 + ',48%,35%)'; g.fillRect(0, 0, 160, 90);
        g.fillStyle = '#fff'; g.fillRect((f * 5) % 130, 30, 30, 30); f++;
      };
      try {
        const rec = new MediaRecorder(stream, { mimeType: mime });
        rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
        const done = new Promise((ok, fail) => { rec.onstop = ok; rec.onerror = e => fail(e.error); });
        draw(); timer = setInterval(draw, 33); rec.start(100);
        await new Promise(r => setTimeout(r, 1000));
        rec.stop();
        await Promise.race([done, new Promise((_, no) => setTimeout(() => no(new Error('recorder timeout')), 3000))]);
      } finally {
        clearInterval(timer); stream.getTracks().forEach(t => t.stop());
      }
      ${ITEM}.blob = new Blob(parts, { type: 'video/webm' });
      return ${ITEM}.blob.size > 0;
    })()`);

    // 2) Open the video item and wait for decoded frames on #clip.
    await check('clip has frames', `(show(2), __movie.until(() => {
      const v = document.querySelector('#clip');
      if (!v || v.readyState < 2 || !v.videoWidth) return false;
      __movie.clip = v; __movie.src = v.getAttribute('src'); return true;
    }, 5000, 'clip produced no frames').then(() => true))`);
    await check('#big hidden', `!__movie.seen(document.querySelector('#big'))`);
    await check('#clip visible', `__movie.seen(__movie.clip)`);
    await check('clip loops in viewer', `__movie.clip.loop`);
    await check('controls click keeps viewer open', `(__movie.clip.dispatchEvent(new MouseEvent('click', { bubbles: true })),
      new Promise(r => setTimeout(r, 200)).then(() => shown === 2 && __movie.seen(__movie.clip)))`);
    await shot('video');

    // 3) Next button advances and releases the old clip.
    await check('next advances', `(document.querySelector('.viewer-next').click(), shown)`, 3);
    await wait(150);
    await check('old clip released', `({ hasSrc: __movie.clip.hasAttribute('src'),
      paused: __movie.clip.paused })`, { hasSrc: false, paused: true });

    // 4) Slideshow: no looping, advance on 'ended' well before the 4s photo duration.
    await check('slide clip ready, not looping', `(startSlides(2), __movie.t0 = performance.now(),
      __movie.until(() => document.querySelector('#clip')?.readyState >= 1, 3000, 'no slide clip').then(() => {
        const v = document.querySelector('#clip'); __movie.ended = false;
        v.addEventListener('ended', () => { __movie.ended = true; }, { once: true });
        return { sliding, loop: v.loop };
      }))`, { sliding: true, loop: false });
    await check('advances on video end before 4s', `__movie.until(() => shown === 3, 4000, 'no advance within 4s')
      .then(() => ({ shown, ended: __movie.ended, fast: performance.now() - __movie.t0 < 4000 }))`,
      { shown: 3, ended: true, fast: true });
    await run(`(stopSlides(), sliding)`);
  } finally {
    await run(`(() => {
      try { if (sliding) stopSlides(); } catch (e) {}
      if (window.__movie) ${ITEM}.blob = __movie.old;
      delete window.__movie;
      show(0);
      return true;
    })()`);
  }
}
