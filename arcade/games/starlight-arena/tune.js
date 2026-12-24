/* 「砂城 · 星光行动」 numbers. Our own tuning in the CS family. No DOM. */
(() => {
  'use strict';
  const RAD = Math.PI / 180;
  const MOVE = Object.freeze({
    TICK: 1 / 64, friction: 5.2, stopSpeed: 1.524, accel: 5.5, airAccel: 12, airCap: 0.57,
    gravity: 15.24, jump: 5.75, stepUp: 0.34, coyote: 0.060, jumpBuffer: 0.080,
    radius: 0.35, height: 1.83, crouchHeight: 1.37, eye: 1.63, crouchEye: 1.17, crouchBlend: 0.120,
    walk: 0.52, crouch: 0.34, accurate: 0.34, landPenalty: 0.8, landTime: 0.180,
  });
  // pattern: degrees added per shot [right+, up+]; the offset of shot i is the sum of entries 0..i.
  const pairs = text => Object.freeze(text.trim().split(/\s+/).map(p => Object.freeze(p.split(',').map(Number))));
  const AK = pairs(`0,0 .05,.42 -.08,.62 .06,.80 .10,.88 .14,.86 .10,.74 -.28,.60 -.62,.40 -.74,.18 -.52,.10 -.20,.12
    .30,.14 .72,.02 .90,-.06 .84,.04 .62,.08 .36,.06 .16,.04 .24,-.04 -.10,.06 -.46,.04 -.74,-.02 -.80,.04 -.62,.02
    -.40,.04 -.18,0 .20,.04 .42,-.02 .38,.02`);
  const M4 = pairs(`0,0 .02,.30 -.05,.42 .04,.52 .08,.56 -.10,.52 -.22,.44 -.36,.30 -.34,.18 -.12,.12 .24,.10 .46,.06
    .54,.02 .46,.04 .26,.05 .08,.03 -.16,.04 -.34,.02 -.40,.02 -.26,.02`);
  const kicks = (n, first, up, side) => Object.freeze([[0, 0], ...Array.from({ length: n - 1 }, (_, i) =>
    [i % 2 ? -side : side, i ? up : first])].map(p => Object.freeze(p)));

  const gun = o => Object.freeze({ kind: 'gun', auto: false, silenced: false, armorPass: 1, crouchCone: o.cone, price: 0,
    killReward: 300, ...o });
  const nade = (id, zh, price, max) => Object.freeze({ id, zh, price, max, slot: 4, kind: 'nade', draw: .6, speed: 4.5,
    interval: 1, mag: 0, reserve: 0, killReward: 300, kick: 0 });
  const WEAPONS = Object.freeze({
    ak: gun({ id: 'ak', zh: 'AK「赤砂」', slot: 1, auto: true, damage: 36, armorPass: .775, range: .98, interval: .100,
      mag: 30, reserve: 90, cone: .24, crouchCone: .18, moveMax: 5.5, air: 9, bloom: .10, tau: .30, reload: 2.45,
      lands: 1.65, draw: 1.0, price: 2700, speed: 4.10, pattern: AK, kick: 1 }),
    m4: gun({ id: 'm4', zh: 'M4A1-S「夜莺」', slot: 1, auto: true, silenced: true, damage: 33, armorPass: .70, range: .97,
      interval: .100, mag: 20, reserve: 80, cone: .20, crouchCone: .15, moveMax: 4.6, air: 8, bloom: .08, tau: .27,
      reload: 3.05, lands: 2.10, draw: 1.1, price: 2900, speed: 4.29, pattern: M4, kick: .75 }),
    awp: gun({ id: 'awp', zh: 'AWP「长虹」', slot: 1, damage: 115, armorPass: .975, range: .99, interval: 1.45, mag: 5,
      reserve: 30, cone: 3.4, scopedCone: .08, moveMax: 9, air: 14, bloom: 0, tau: .3, reload: 3.65, lands: 2.60,
      draw: 1.25, price: 4750, killReward: 100, speed: 3.81, scopedSpeed: 1.91, pattern: Object.freeze([[0, 0]]),
      viewKick: 2.6, kick: 2.4 }),
    deagle: gun({ id: 'deagle', zh: 'Deagle「金隼」', slot: 2, damage: 53, armorPass: .932, range: .85, interval: .225,
      mag: 7, reserve: 35, cone: .22, crouchCone: .17, moveMax: 6, air: 11, bloom: .75, tau: .42, reload: 2.20,
      lands: 1.50, draw: 1.0, price: 700, speed: 4.38, pattern: kicks(7, 1.9, 1.4, .25), kick: 2.0 }),
    usp: gun({ id: 'usp', zh: 'USP-S「静水」', slot: 2, silenced: true, damage: 35, armorPass: .505, range: .91,
      interval: .170, mag: 12, reserve: 24, cone: .23, crouchCone: .18, moveMax: 2.6, air: 6, bloom: .22, tau: .24,
      reload: 2.20, lands: 1.50, draw: .9, speed: 4.57, pattern: kicks(12, .55, .55, .08), kick: .7 }),
    glock: gun({ id: 'glock', zh: '手枪「沙雀」', slot: 2, damage: 30, armorPass: .47, range: .85, interval: .150, mag: 20,
      reserve: 120, cone: .28, crouchCone: .22, moveMax: 2.6, air: 6, bloom: .14, tau: .24, reload: 2.20, lands: 1.50,
      draw: .9, price: 200, speed: 4.57, pattern: kicks(20, .5, .5, .1), kick: .65 }),
    knife: Object.freeze({ id: 'knife', zh: '战术匕首', slot: 3, kind: 'knife', slash: 40, heavy: 65, back: 3, reach: 1.4,
      armorPass: .85, range: 1, interval: .42, heavyInterval: 1.0, draw: .6, speed: 4.76, mag: 0, reserve: 0,
      killReward: 1500, kick: 0 }),
    flash: nade('flash', '闪光弹', 200, 2),
    smoke: nade('smoke', '烟雾弹', 300, 1),
    he: nade('he', '高爆手雷', 300, 1),
  });
  const ORDER = Object.freeze(['ak', 'm4', 'awp', 'deagle', 'usp', 'glock', 'knife']);
  const NADES = Object.freeze(['flash', 'smoke', 'he']);
  const NADE = Object.freeze({ gravity: 15.24, bounce: .45, grip: .75, full: 18, mid: 13, lob: 8, inherit: .6, prime: .3,
    fuse: 1.6, smokeRest: .3, smokeMax: 3, spheres: 14, rMin: 1.5, rMax: 2.2, fill: 3.6, bloom: .6, hold: 15, fade: 2.5,
    block: 1.1, hole: 1.6, holeTime: 2.5, flashMax: 4.8, flashRange: 28, heDamage: 98, heSigma: 2.23, heCut: 6.7, heArmor: .575 });
  const ZONES = Object.freeze({ head: 4, chest: 1, arm: 1, stomach: 1.25, leg: .75 });
  const SCOPE = Object.freeze({ fov: Object.freeze([74, 30, 9]), raise: .090, settle: .180 });
  const SPRAY = Object.freeze({ recoverAfter: 1.2, perShot: .055, viewShare: .45, viewTau: .11, shotPunch: .35 });
  const LOOK = Object.freeze({ degPerPx: .022, sens: 2.0 });

  globalThis.ArenaTune = Object.freeze({ RAD, MOVE, WEAPONS, ORDER, NADES, NADE, ZONES, SCOPE, SPRAY, LOOK });
})();
