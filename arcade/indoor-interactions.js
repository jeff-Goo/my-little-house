// Live indoor seats and props. Classic script: loading touches no DOM, WebGL or
// audio. Everything that does arrives through the ctx given to activate / tick.
'use strict';

const houseIndoorInteractions = (() => {
  const RANGE = 1.2, WALL_RANGE = 1.6, HYSTERESIS = .15, PEAK = .12;
  const PITCH_UP = 32 * Math.PI / 180, PITCH_S = .6;

  // ---------------------------------------------------------------- spots
  // box = footprint [x0, x1, z0, z1] in area-local metres (the hall's are world);
  // stand = where a click from farther away walks to; h = pick box height.
  const around = (x, z, hx, hz = hx) => [x - hx, x + hx, z - hz, z + hz];
  const spot = o => Object.freeze({ level: 0, range: RANGE, y: 0, h: 1.3, ...o });
  // eyeY and seatY are above the spot's own floor.
  const seat = o => spot({ kind: 'seat', seatY: .47, pair: null, ...o });
  const SPOTS = Object.freeze([
    seat({ id: 'hearth-sofa', scene: '大厅', name: '壁炉沙发', x: -6.2, z: 4.2, look: [-9.47, 4.2],
      eyeY: 1.10, box: [-6.65, -5.75, 3.0, 5.4], stand: [-5.3, 4.2], pair: 'fire-hall' }),
    seat({ id: 'tea-banquette', scene: '大厅', name: '茶座长椅', x: 9.41, z: 4.2, look: [7.6, 4.2],
      eyeY: 1.12, box: [9.0, 9.82, 2.6, 5.8], stand: [8.55, 3.0], pair: 'tea' }),
    seat({ id: 'loveseat', scene: '大厅', name: '听歌角双人沙发', x: -8.5, z: -8.7, look: [0, 0],
      eyeY: 1.08, box: around(-8.5, -8.7, .7), stand: [-7.3, -7.6] }),
    seat({ id: 'reading-nook', scene: '大厅', name: '阅读角扶手椅', x: 8.6, z: -9.4, look: [0, 0],
      eyeY: 1.10, box: around(8.6, -9.4, .48), stand: [7.7, -8.6] }),
    ...[-1, 1].map(s => seat({ id: s < 0 ? 'lounger-w' : 'lounger-e', scene: '大厅', level: 1, y: 5.4,
      name: '露台躺椅', x: s * 4.5, z: 19.95, look: [s * 4.5, 30], eyeY: .82, seatY: .42, pitchUp: true,
      box: [s * 4.5 - .45, s * 4.5 + .45, 19.1, 20.85], stand: [s * 3.4, 19.6] })),
    ...[-1, 1].map(s => seat({ id: s < 0 ? 'settee-n' : 'settee-s', scene: '音乐室', name: '丝绒长沙发',
      x: 1.8, z: s * 4.4, look: [-6.3, 0], eyeY: 1.08,
      box: s < 0 ? [.5, 3.1, -4.9, -3.9] : [.5, 3.1, 3.9, 4.9], stand: [1.8, s * 3.2] })),

    spot({ id: 'fire-hall', kind: 'fire', scene: '大厅', name: '壁炉', verb: '添柴', x: -9.47, z: 4.2,
      box: [-9.82, -9.12, 3.1, 5.3], stand: [-8.4, 4.2], h: 1.7 }),
    spot({ id: 'fire-study', kind: 'fire', scene: '日记室', name: '壁炉', verb: '添柴', x: 11.2, z: 0,
      box: [10.9, 11.45, -1.4, 1.4], stand: [10.0, 0], h: 1.7 }),
    spot({ id: 'tea', kind: 'tea', scene: '大厅', name: '茶桌', verb: '斟茶', x: 7.6, z: 4.2,
      box: around(7.6, 4.2, .5), stand: [6.5, 4.2], h: 1.05 }),
    ...[['guitar-c', -2.6, 'Cmaj7 · 尼龙弦'], ['guitar-a', 0, 'Am7 · 钢弦'], ['guitar-f', 2.6, 'Fmaj7 · 暖音']]
      .map(([id, x, chord]) => spot({ id, kind: 'guitar', scene: '音乐室', name: '木吉他', verb: '拨弦', chord,
        x, z: -5.6, box: around(x, -5.6, .4, .12), stand: [x, x > 2 ? -5.24 : -4.9], range: WALL_RANGE, y: 1.6, h: 2.1 })),
    spot({ id: 'vinyl', kind: 'vinyl', scene: '音乐室', name: '黑胶唱机', verb: '播放 / 停止', x: 6.92, z: 5.19,
      box: [5, 9, 4.95, 5.45], stand: [6.92, 4.3] }),
    spot({ id: 'library', kind: 'library', scene: '大厅', level: 1, y: 5.4, name: '书岛', verb: '抽一张书签',
      x: 0, z: 14.5, box: [-1.5, 1.5, 13.5, 15.5], stand: [0, 12.7] }),
  ]);
  const byId = id => SPOTS.find(s => s.id === id) || null;

  const CARDS = Object.freeze([
    '慢一点也没关系，今天走过的每一步都算数。',
    '窗外的光换了颜色，手里的事也可以换个做法。',
    '把一个难题睡一觉，它常常自己松开一角。',
    '认真喝完一杯水，也是在照顾自己。',
    '写下来的烦恼，会比想象中小一些。',
    '喜欢的事不必做得很好，做着开心就够了。',
    '灯亮着的地方，总有人在等一个好消息。',
    '昨天没读完的那一页，还安静地等着你。',
    '问一句“我现在需要什么”，再决定下一步。',
    '种子在土里的时候，看上去什么也没发生。',
    '给朋友发一句问候，不需要任何理由。',
    '今晚的星星很远，但抬头这件事很近。',
  ]);

  const CHORDS = {
    'guitar-c': { type: 'triangle', cut: 2600, hz: [130.81, 164.81, 196.00, 246.94] },
    'guitar-a': { type: 'sawtooth', cut: 3500, hz: [110.00, 164.81, 196.00, 261.63] },
    'guitar-f': { type: 'sine', cut: 1400, hz: [87.31, 130.81, 164.81, 220.00] },
  };
  const LOFI = [[174.61, 220.00, 261.63, 329.63], [164.81, 196.00, 246.94, 293.66],
    [146.83, 174.61, 220.00, 261.63], [130.81, 164.81, 196.00, 246.94]];

  // ---------------------------------------------------------------- state
  let time = 0, scene = null, sit = null, pitchLeft = 0, pitched = 0, teaAt = -Infinity;
  let vinyl = false, chord = 0, chordAt = 0, card = -1, last = null;
  let ac = null, bus = null, noise = null;
  const stoked = {};            // scene -> time the fire was last fed
  const voices = new Map();     // source node -> 'loop' | 'shot'

  const still = ctx => !!ctx?.reducedMotion?.();

  // ---------------------------------------------------------------- selection
  function edge(s, x, z) {
    const [x0, x1, z0, z1] = s.box;
    return Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
  }
  const reaches = (s, at) => s.scene === at.scene && (at.scene !== '大厅' || s.level === (at.level === 1 ? 1 : 0)) &&
    edge(s, at.x, at.z) <= s.range;
  // at = {scene, level, x, z, face}. The last winner holds until beaten by .15.
  function nearest(at) {
    let best = null, low = Infinity, held = Infinity;
    for (const s of SPOTS) {
      if (!reaches(s, at)) continue;
      const dx = s.x - at.x, dz = s.z - at.z, d = Math.hypot(dx, dz);
      const dot = d > 1e-6 ? (Math.sin(at.face || 0) * dx + Math.cos(at.face || 0) * dz) / d : 0;
      const score = edge(s, at.x, at.z) - .4 * dot;
      if (s === last) held = score;
      if (score < low) { low = score; best = s; }
    }
    if (held < Infinity && low > held - HYSTERESIS) best = last;
    return last = best;
  }

  // ---------------------------------------------------------------- sitting
  const seatedSpot = kid => sit && kid?.seated?.id === 'villa-' + sit.spot.id ? sit.spot : null;
  const atSeat = () => Math.hypot(sit.kid.x - sit.spot.x, sit.kid.z - sit.spot.z) < .5;
  // Back to where the kid sat down from, unless someone has already moved them.
  function stand() {
    if (!sit) return;
    const { kid, seated, rig, firstPerson } = sit;
    // Give back the sky-gazing tilt, or it would add up from seat to seat.
    if (pitched) rig?.lookUp?.(-pitched, firstPerson);
    pitched = 0;
    if ((!kid.seated || kid.seated === seated) && atSeat()) {
      Object.assign(kid, { x: seated.preX, z: seated.preZ, level: seated.preLevel, y: seated.preY });
    }
    if (kid.seated === seated) kid.seated = null;
    sit = null;
    pitchLeft = 0;
  }
  function sitDown(s, ctx) {
    stand();
    const kid = ctx.kid, face = Math.atan2(s.look[0] - s.x, s.look[1] - s.z);
    const seated = { id: 'villa-' + s.id, y: s.y + s.seatY, eyeY: s.eyeY,
      preX: kid.x, preZ: kid.z, preLevel: kid.level, preY: kid.y };
    // room.js stands a moving kid through houseCinema.standUp, which reads these.
    seated.standX = kid.x;
    seated.standZ = kid.z;
    Object.assign(kid, { x: s.x, z: s.z, y: s.y, level: s.level, face, moving: false, vx: 0, vz: 0, seated });
    sit = { spot: s, kid, seated, rig: ctx.cameraRig, firstPerson: ctx.firstPerson };
    ctx.cameraRig?.setYaw?.(face - Math.PI);
    pitchLeft = s.pitchUp && !still(ctx) ? PITCH_S : 0;
  }

  // ---------------------------------------------------------------- audio
  // One context, made on the first gesture. Everything runs through a clip to
  // [-1, 1] and then a .12 master, so overlapping sounds never exceed it.
  function audio(ctx) {
    if (ctx?.muted?.()) return null;
    try {
      if (!ac) {
        const AC = ctx?.AudioContext || globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!AC) return null;
        ac = new AC();
        const master = ac.createGain();
        master.gain.value = PEAK;
        master.connect(ac.destination);
        bus = ac.createWaveShaper();
        bus.curve = new Float32Array([-1, 0, 1]);
        bus.connect(master);
      }
      if (ac.state === 'suspended') ac.resume?.()?.catch?.(() => {});
      return ac;
    } catch { ac = bus = null; return null; }
  }
  function play(source, kind, at, dur, peak, filter) {
    const gain = ac.createGain();
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.linearRampToValueAtTime(peak, at + .012);
    gain.gain.exponentialRampToValueAtTime(.0001, at + dur);
    if (filter) {
      const f = ac.createBiquadFilter();
      f.type = filter[0];
      f.frequency.value = filter[1];
      source.connect(f);
      f.connect(gain);
    } else source.connect(gain);
    gain.connect(bus);
    voices.set(source, kind);
    source.onended = () => { voices.delete(source); gain.disconnect?.(); };
    source.start(at);
    source.stop(at + dur + .02);
  }
  function note(hz, type, kind, delay, dur, peak, filter) {
    const o = ac.createOscillator();
    o.type = type;
    o.frequency.value = hz;
    play(o, kind, ac.currentTime + delay, dur, peak, filter);
  }
  function crackle() {
    if (!noise) {
      noise = ac.createBuffer(1, Math.floor(ac.sampleRate * 2.4), ac.sampleRate);
      const d = noise.getChannelData(0);
      let pop = 0;
      for (let i = 0; i < d.length; i++) {
        if (Math.random() < 14 / ac.sampleRate) pop = .5 + Math.random() * .5;
        d[i] = (Math.random() * 2 - 1) * (.08 + pop);
        pop *= .992;
      }
    }
    const src = ac.createBufferSource();
    src.buffer = noise;
    play(src, 'shot', ac.currentTime, 2.4, .7, ['bandpass', 1100]);
  }
  function silence(kind) {
    for (const [source, k] of [...voices]) {
      if (kind && k !== kind) continue;
      try { source.stop(); } catch {}
      voices.delete(source);
    }
  }
  function loopStep(ctx) {
    if (ctx.stereoPlaying?.() || ctx.muted?.()) { silence('loop'); chordAt = time; return; }
    if (time < chordAt || !audio(ctx)) return;
    for (const hz of LOFI[chord % LOFI.length]) note(hz, 'triangle', 'loop', 0, 2.1, .16, ['lowpass', 900]);
    chord++;
    chordAt = time + 2;
  }

  // ---------------------------------------------------------------- props
  function drawCard(ctx) {
    const random = ctx.random || Math.random;
    // Pick among the other eleven, so a card never repeats at once.
    card = card < 0 ? Math.floor(random() * CARDS.length)
      : (card + 1 + Math.floor(random() * (CARDS.length - 1))) % CARDS.length;
    return CARDS[card];
  }
  function library(ctx) {
    const desk = ctx.sheet?.('书岛书签');
    if (!desk) return;
    const text = ctx.element('p', drawCard(ctx), desk);
    text.className = 'readingCard';
    ctx.element('button', '再抽一张', desk, () => { text.textContent = drawCard(ctx); });
  }
  const PROPS = {
    fire(s, ctx) {
      stoked[s.scene] = time;
      if (audio(ctx)) crackle();
      ctx.toast?.('添了一根暖木柴，炉火更旺了。');
    },
    tea(s, ctx) {
      teaAt = time;
      if (audio(ctx)) {
        note(2100, 'sine', 'shot', 0, .35, .4);
        note(3400, 'sine', 'shot', .07, .25, .25);
      }
      ctx.toast?.('茶刚好，慢慢喝。');
    },
    guitar(s, ctx) {
      const c = CHORDS[s.id];
      if (audio(ctx)) c.hz.forEach((hz, i) => note(hz, c.type, 'shot', i * .028, 1.6, .2, ['lowpass', c.cut]));
      ctx.toast?.(s.chord);
    },
    vinyl(s, ctx) {
      vinyl = !vinyl;
      if (!vinyl) silence('loop');
      else { chord = 0; chordAt = time; loopStep(ctx); }
      ctx.toast?.(!vinyl ? '唱针抬起来了。'
        : ctx.stereoPlaying?.() ? '唱片静静转着，音响正在播放。' : '唱片转起来了。');
    },
    library(s, ctx) { library(ctx); },
  };
  // A seat sits the kid down; a prop answers where the kid already is.
  function activate(target, ctx) {
    const s = typeof target === 'string' ? byId(target) : target;
    if (!s || !ctx) return false;
    scene = s.scene;
    if (s.kind === 'seat') sitDown(s, ctx);
    else PROPS[s.kind](s, ctx);
    return true;
  }

  // Once a frame.
  function tick(dt, ctx) {
    time += dt > 0 ? dt : 0;
    if (scene !== null && ctx.scene !== scene) dispose();
    scene = ctx.scene;
    if (sit && sit.kid.seated !== sit.seated) stand();
    // A map jump moves a seated kid without standing them up.
    if (sit && !atSeat()) stand();
    if (sit && pitchLeft > 0) {
      const step = Math.min(pitchLeft, dt);
      pitchLeft -= step;
      const tilt = PITCH_UP * step / PITCH_S;
      ctx.cameraRig?.lookUp?.(tilt, ctx.firstPerson);
      pitched += tilt;
      sit.firstPerson = ctx.firstPerson;
    }
    if (vinyl) loopStep(ctx);
  }

  const glowBoost = name => {
    const t = time - (stoked[name] ?? -Infinity);
    return t >= 0 && t < 8 ? 1 + 1.4 * (1 - t / 8) ** 2 : 1;
  };

  // Steam and the turning record, in the coordinates of the area being drawn.
  function drawEffects(name, paint, reduced) {
    if (name === '大厅' && !reduced) {
      const age = time - teaAt;
      if (age >= 0 && age < 3) for (let i = 0; i < 6; i++) {
        const u = age * .8 - i * .14;
        if (u <= 0 || u >= 1.6) continue;
        const k = u / 1.6, size = .035 + .03 * Math.sin(k * Math.PI);
        paint(7.6 + Math.sin(u * 4 + i) * .07, .95 + k * .6, 4.2 + Math.cos(u * 3 + i * 2) * .07,
          size * (1 - k * .6), size, size * (1 - k * .6), '#f4efe6', .7);
      }
    }
    if (name === '音乐室' && vinyl) {
      const a = reduced ? 0 : time * 3.5;
      paint(6.92 + Math.cos(a) * .11, 1.047, 5.19 + Math.sin(a) * .11, .06, .012, .03, '#fff6e3', .6);
    }
  }

  function pickBoxes(name, level) {
    return SPOTS.filter(s => s.scene === name && (name !== '大厅' || s.level === level)).map(s => {
      const [x0, x1, z0, z1] = s.box, pad = .08;
      return ['indoor', [x0 - pad, s.y, z0 - pad], [x1 + pad, s.y + s.h, z1 + pad], s.id];
    });
  }

  // Leaving a room: stand up, stop every voice, clear every effect.
  function dispose() {
    stand();
    silence();
    vinyl = false;
    chord = chordAt = 0;
    teaAt = -Infinity;
    for (const key of Object.keys(stoked)) delete stoked[key];
    last = null;
    scene = null;
  }

  return Object.freeze({
    SPOTS, CARDS, nearest, activate, tick, drawEffects, pickBoxes, glowBoost, dispose,
    spot: byId, reaches, seatedSpot, vinylOn: () => vinyl,
  });
})();
if (typeof globalThis !== 'undefined') globalThis.houseIndoorInteractions = houseIndoorInteractions;
