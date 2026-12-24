/* The three tracks as pure data; course.js turns one into a course. +z runs down the course, x is
   sideways. Heights of `ramp` decks, and of anything on the hill, come from `hill`. No DOM, no THREE. */
(() => {
  'use strict';
  const box = (x0, x1, z0, z1, y = 0, kind = 'deck') => ({ x0, x1, z0, z1, y, kind });
  const ramp = (x0, x1, z0, z1, kind) => ({ x0, x1, z0, z1, kind, ramp: true });
  const spot = (x, y, z) => ({ x, y, z });
  // [x, z, dive]
  const way = points => points.map(([x, z, dive]) => ({ x, z, dive: !!dive }));
  const hillOf = (z0, z1, base = 0) => {
    const slope = Math.tan(14 * Math.PI / 180);
    return { z0, z1, base, slope, top: base + (z1 - z0) * slope };
  };
  const arm = (x, z, omega, high, phase, extra) => ({ x, z, y: 0, len: 4.6, omega, lo: high ? 1.25 : 0.25, hi: high ? 1.95 : 0.9, phase, ...extra });
  const geysers = (zs, low, rise, lift, lag, r = 1.4) => zs.map((z, i) => ({ x: 0, z, r, low: low + rise * i, high: low + rise * i + lift, offset: lag * i, period: 3 }));

  // ------------------------------------------------------------ 夏日水上乐园
  const classic = (() => {
    const hill = hillOf(142, 184), TOP = hill.top, BELL_Y = TOP + 6;
    return {
      id: 'classic', name: '夏日水上乐园', tier: '标准', badge: '🌞', theme: 'summer', medals: [40, 50, 65], length: 230,
      hill, bellY: BELL_Y, booster: { x0: -1, x1: 1 },
      hints: ['低杆跳过去 · 高杆按 C 蹲下或 X 趴下', '出拳拍红色急停钮，拳套停 2.5 秒', '踩红球或走荷叶 · 彩虹门要蹲着过',
        '打爆裂开的西瓜能加速 · 充气隧道里趴着爬', '转台、喷泉，登顶出拳敲响金钟！'],
      stages: [
        { n: 1, name: '煎饼早操', z0: 10, z1: 50 }, { n: 2, name: '拳击长廊', z0: 56, z1: 94 },
        { n: 3, name: '大红球', z0: 100, z1: 136 }, { n: 4, name: '西瓜滚坡', z0: 142, z1: 184 },
        { n: 5, name: '冲天摇铃塔', z0: 190, z1: 230 },
      ],
      solids: [
        box(-6, 6.8, -2, 10, 0, 'checkpoint'),
        box(-5, 5, 10, 50),                                                        // pancake deck
        box(5.6, 6.8, 10, 21, 0, 'rail'), box(5.6, 6.8, 23, 35, 0, 'rail'), box(5.6, 6.8, 37, 50, 0, 'rail'),
        box(-6, 6.8, 50, 56, 0, 'checkpoint'),
        box(-1.1, 1.1, 56, 94, 0, 'ledge'),
        box(1.1, 2.4, 62.9, 65.6, 0, 'alcove'), box(1.1, 2.4, 73.9, 76.6, 0, 'alcove'), box(1.1, 2.4, 84.9, 87.6, 0, 'alcove'),
        box(-6, -4.4, 62, 65.6, 0, 'buoy'), box(-6, -4.4, 71.6, 75.2, 0, 'buoy'), box(-6, -4.4, 81.2, 84.8, 0, 'buoy'),
        box(-6, -4.4, 90.6, 93.4, 0, 'buoy'),
        box(-6, 6.8, 94, 100, 0, 'checkpoint'),
        box(3.4, 5.8, 103, 105.6, 0, 'lily'), box(3.4, 5.8, 108.8, 111.4, 0, 'lily'), box(3.4, 5.8, 114.6, 117.2, 0, 'lily'),
        box(3.4, 5.8, 120.4, 123, 0, 'lily'), box(3.4, 5.8, 126.2, 128.8, 0, 'lily'),
        box(-7, 7, 129.4, 142, 0, 'checkpoint'),
        ramp(-5, 5, 142, 184, 'slope'),
        ...[150, 162, 174].flatMap(z => [ramp(-7, -5, z, z + 3, 'alcove'), ramp(5, 7, z, z + 3, 'alcove')]),
        box(-7, 7, 184, 190.2, TOP, 'checkpoint'),
        box(-5, 5, 222.4, 236, BELL_Y, 'bell'),
      ],
      obstacles: {
        turntable: [17, 30, 43].map((z, i) => ({ x: 0, z, y: 0, r: 4.6, omega: i % 2 ? -0.55 : 0.55 })),
        // lo..hi is the band an arm sweeps above its floor: hop the low ones, duck (C) or crawl (X) the high ones.
        sweeper: [
          { x: 0, z: 17, y: 0, len: 4.6, omega: 1.7, lo: 0.25, hi: 0.9, phase: 0 },
          { x: 0, z: 30, y: 0, len: 4.6, omega: -1.9, lo: 1.25, hi: 1.95, phase: 0 },
          { x: 0, z: 43, y: 0, len: 4.6, omega: 1.8, lo: 0.25, hi: 0.9, phase: 0 },
          { x: 0, z: 43, y: 0, len: 4.6, omega: 1.8, lo: 1.25, hi: 1.95, phase: Math.PI, share: 2 },
          { x: 0, z: 194, y: TOP, len: 2.7, omega: -1.3, lo: 0.25, hi: 0.9, phase: 0 },  // none on the second carousel: it is the geyser queue
        ],
        glove: [61.5, 67, 72.5, 78, 83.5, 89].map(z => ({ x: -3.2, z, y: 0 })),
        ball: [104, 110.6, 117.2, 123.8].map(z => ({ x: 0, z, y: -0.4, r: 1.6 })),
        melons: [{ period: 2.2, speed: 8, r: 0.7, z0: 142, z1: 184 }],
        carousel: [{ x: 0, z: 194, y: TOP, r: 3.6, omega: 0.9 }, { x: 0, z: 202, y: TOP, r: 3.6, omega: -0.9 }],
        geyser: geysers([208.4, 213.8, 219.2], TOP, 2, 2, 1.5),
        rope: [{ x: -4.2, z: 212.4, r: 0.9, y0: TOP - 0.6, y1: TOP + 3.2, to: spot(-3, BELL_Y, 224.5) }],
      },
      // Things over your head: a body taller than `clear` cannot pass. `ramp` ones sit on the hill.
      overheads: [
        { kind: 'arch', x0: -7, x1: 7, z0: 134.8, z1: 135.4, clear: 1.28, top: 2.4, ramp: false },
        { kind: 'tunnel', x0: -4.9, x1: -3.1, z0: 157, z1: 168, clear: 0.85, top: 1.3, ramp: true },
      ],
      buttons: [64.25, 80.75].map(z => ({ x: -0.9, z, reach: 8.5 })),
      shutters: [],
      gates: [[10, 0, 'coral'], [56, 0, 'grape'], [100, 0, 'pink'], [142, 0, 'mint'], [190, TOP, 'sun']],
      walls: [{ z0: 59, z1: 92 }],
      // 0 = the start, 1..4 = the decks between stages, 5 = the golden bell.
      checkpoints: [
        [-2, spot(0, 0, 0)], [50, spot(0, 0, 53)], [94, spot(0, 0, 97)], [129.4, spot(0, 0, 138)],
        [184, spot(0, TOP, 187)], [229, spot(0, BELL_Y, 230)],
      ],
      finish: { z: 229, bellZ: 230.6 },
      // AI waypoints, per stage: the main line and the risk line. `dive` marks a jump-dive gap.
      waypoints: {
        main: [
          way([[0, 10], [0, 24], [0, 37], [0, 53]]),
          way([[0, 57], [0, 75], [0, 93], [0, 97]]),
          way([[4.6, 99.2], [4.6, 104.3], [4.6, 110.1], [4.6, 115.9], [4.6, 121.7], [4.6, 127.5], [3, 133], [0, 138]]),
          way([[-2, 143], [-2, 156], [-2, 170], [0, 187]]),
          way([[0, 189.6], [0, 194], [0, 202], [0, 208.4], [0, 213.8], [0, 219.2], [0, 225], [0, 231]]),
        ],
        risk: [
          way([[6.2, 9], [6.2, 22], [6.2, 36], [6.2, 49], [2, 53]]),
          way([[-5.2, 55], [-5.2, 63.8, 1], [-5.2, 73.4, 1], [-5.2, 83, 1], [-5.2, 92, 1], [0, 97]]),
          way([[0, 99.4], [0, 104], [0, 110.6], [0, 117.2], [0, 123.8], [0, 133], [0, 138]]),
          way([[0, 143], [0, 156], [0, 170], [0, 187]]),
          way([[0, 189.6], [0, 194], [-1, 202], [-2.6, 204.4], [-4.2, 212.4, 1], [-2, 225], [0, 231]]),
        ],
      },
    };
  })();

  // ------------------------------------------------------------ 霓虹夜市
  const neon = (() => {
    const hill = hillOf(142, 184), TOP = hill.top, BELL_Y = TOP + 8;
    const LOW_PHASE = 0, HIGH_PHASE = -Math.PI / 2;          // the high arm follows the low one by 90°, 0.75 s
    return {
      id: 'neon', name: '霓虹夜市', tier: '进阶', badge: '🏮', theme: 'neon', medals: [44, 54, 70], length: 236,
      hill, bellY: BELL_Y, booster: { x0: -1, x1: 1 },
      hints: ['每个转盘两根杆：先跳、落地、马上蹲', '连拍两个急停钮，一口气冲过八只拳套', '踩红球弹起，落地立刻滑铲钻彩门',
        '两波西瓜交错滚下，总有一条道是空的', '烟花喷泉登顶，胆大的抓绳子直飞！'],
      stages: [
        { n: 1, name: '灯笼转盘', z0: 10, z1: 50 }, { n: 2, name: '双钮拳廊', z0: 56, z1: 94 },
        { n: 3, name: '红球接拱门', z0: 100, z1: 136 }, { n: 4, name: '双浪西瓜', z0: 142, z1: 184 },
        { n: 5, name: '烟花塔', z0: 190, z1: 236 },
      ],
      solids: [
        box(-6, 6.8, -2, 10, 0, 'checkpoint'),
        box(-5, 5, 10, 50),
        box(5.6, 6.8, 10, 21, 0, 'rail'), box(5.6, 6.8, 23, 35, 0, 'rail'), box(5.6, 6.8, 37, 50, 0, 'rail'),
        box(-6, 6.8, 50, 56, 0, 'checkpoint'),
        box(-1.1, 1.1, 56, 94, 0, 'ledge'),
        box(-6, -4.4, 62, 65.6, 0, 'buoy'), box(-6, -4.4, 71.6, 75.2, 0, 'buoy'), box(-6, -4.4, 81.2, 84.8, 0, 'buoy'),
        box(-6, -4.4, 90.6, 93.4, 0, 'buoy'),
        box(-6, 6.8, 94, 100, 0, 'checkpoint'),
        box(3.4, 5.8, 103, 105.6, 0, 'lily'), box(3.4, 5.8, 108.8, 111.4, 0, 'lily'), box(3.4, 5.8, 114.6, 117.2, 0, 'lily'),
        box(3.4, 5.8, 120.4, 123, 0, 'lily'), box(3.4, 5.8, 126.2, 128.8, 0, 'lily'),
        box(-7, 7, 129.4, 142, 0, 'checkpoint'),
        ramp(-5, 5, 142, 184, 'slope'),
        ...[150, 162, 174].flatMap(z => [ramp(-7, -5, z, z + 3, 'alcove'), ramp(5, 7, z, z + 3, 'alcove')]),
        box(-7, 7, 184, 190.2, TOP, 'checkpoint'),
        box(-5, 5, 227.8, 242, BELL_Y, 'bell'),
      ],
      obstacles: {
        turntable: [17, 30, 43].map((z, i) => ({ x: 0, z, y: 0, r: 4.6, omega: i % 2 ? -0.55 : 0.55 })),
        sweeper: [17, 30, 43].flatMap((z, i) => [arm(0, z, 2.1, false, LOW_PHASE, { share: 10 + i }), arm(0, z, 2.1, true, HIGH_PHASE, { share: 10 + i })]),
        glove: [60.5, 64.6, 68.7, 72.8, 77, 81.1, 85.2, 89.3].map(z => ({ x: -3.2, z, y: 0 })),
        ball: [104, 110.6, 117.2, 123.8].map(z => ({ x: 0, z, y: -0.4, r: 1.6 })),
        // Two emitters half a period apart, as one list of waves: each blocks 2 lanes, a pair shares a free one.
        melons: [{ period: 1.1, speed: 9.5, r: 0.7, z0: 142, z1: 184, dual: true }],
        carousel: [{ x: 0, z: 194, y: TOP, r: 3.6, omega: 1.1 }, { x: 0, z: 202, y: TOP, r: 3.6, omega: -1.1 }],
        geyser: geysers([208.4, 213.8, 219.2, 224.6], TOP, 2, 2, 1.5),
        rope: [{ x: -4.2, z: 212.4, r: 0.9, y0: TOP - 0.6, y1: TOP + 3.2, to: spot(-3, BELL_Y, 229.9) }],
      },
      overheads: [{ kind: 'arch', x0: -7, x1: 7, z0: 134.2, z1: 134.8, clear: 1.28, top: 2.4, ramp: false }],
      buttons: [58.4, 74.8].map(z => ({ x: -0.9, z, reach: 14.6 })),
      shutters: [],
      gates: [[10, 0, 'pink'], [56, 0, 'sun'], [100, 0, 'coral'], [142, 0, 'pink'], [190, TOP, 'sun']],
      walls: [{ z0: 58, z1: 92 }],
      checkpoints: [
        [-2, spot(0, 0, 0)], [50, spot(0, 0, 53)], [94, spot(0, 0, 97)], [129.4, spot(0, 0, 138)],
        [184, spot(0, TOP, 187)], [234.4, spot(0, BELL_Y, 235.4)],
      ],
      finish: { z: 234.4, bellZ: 236 },
      waypoints: {
        main: [
          way([[0, 10], [0, 24], [0, 37], [0, 53]]),
          way([[0, 57], [0, 75], [0, 93], [0, 97]]),
          way([[0, 99.4], [0, 104], [0, 110.6], [0, 117.2], [0, 123.8], [0, 133], [0, 138]]),
          way([[-2, 143], [-2, 156], [-2, 170], [0, 187]]),
          way([[0, 189.6], [0, 194], [0, 202], [0, 208.4], [0, 213.8], [0, 219.2], [0, 224.6], [0, 230.5], [0, 237]]),
        ],
        risk: [
          way([[6.2, 9], [6.2, 22], [6.2, 36], [6.2, 49], [2, 53]]),
          way([[-5.2, 55], [-5.2, 63.8, 1], [-5.2, 73.4, 1], [-5.2, 83, 1], [-5.2, 92, 1], [0, 97]]),
          way([[4.6, 99.2], [4.6, 104.3], [4.6, 110.1], [4.6, 115.9], [4.6, 121.7], [4.6, 127.5], [3, 133], [0, 138]]),
          way([[0, 143], [0, 156], [0, 170], [0, 187]]),
          way([[0, 189.6], [0, 194], [-1, 202], [-2.6, 204.4], [-4.2, 212.4, 1], [-2, 231], [0, 237]]),
        ],
      },
    };
  })();

  // ------------------------------------------------------------ 星穹风暴塔
  const storm = (() => {
    const DECK = 6;                                            // stages 2 and 3 run this high
    const hill = hillOf(146, 182, DECK), TOP = hill.top, BELL_Y = TOP + 6;
    // Seven fading pads and one solid rest after the third, climbing to DECK in even steps.
    const steps = Array.from({ length: 8 }, (_, i) => ({ x: i === 3 ? 0 : i % 2 ? 2.1 : -2.1, z: 13.4 + 5 * i, y: DECK * (i + 1) / 9, i }));
    const rest = steps[3];
    const tunnels = [[103, 116], [120.5, 133.5]];             // each ends in a 1.2 m pocket, then a shutter
    const gates = tunnels.map(([, end]) => ({ z0: end + 1.2, z1: end + 1.5 }));
    return {
      id: 'storm', name: '星穹风暴塔', tier: '大师', badge: '⚡', theme: 'storm', medals: [52, 64, 82], length: 258,
      hill, bellY: BELL_Y, booster: { x0: -1, x1: 1 },
      hints: ['浮台会缩小消失，边缘闪烁就快走', '6 米大缺口：跳、飞扑、滑铲钻过横梁', '趴着爬过机关，起身出拳开闸门，冲！',
        '两波西瓜加拳套，走旁边稳、走中间快', '抓住第一道喷泉，一路乘到塔顶！'],
      stages: [
        { n: 1, name: '浮星阶', z0: 10, z1: 50 }, { n: 2, name: '俯冲长廊', z0: 58, z1: 94 },
        { n: 3, name: '匍匐机关', z0: 101, z1: 138 }, { n: 4, name: '风暴坡', z0: 146, z1: 182 },
        { n: 5, name: '连珠喷泉', z0: 188, z1: 258 },
      ],
      solids: [
        box(-6, 6, -2, 10, 0, 'checkpoint'),
        box(rest.x - 2, rest.x + 2, rest.z - 1.8, rest.z + 1.8, rest.y, 'alcove'),
        box(-6, 6, 51, 58, DECK, 'checkpoint'),
        box(-4, 4, 64, 73, DECK), box(-4, 4, 79, 88, DECK),
        box(-6, 6, 94, 101, DECK, 'checkpoint'),
        box(-1.6, 1.6, 101, 138, DECK, 'ledge'),
        box(-6, 6, 138, 146, DECK, 'checkpoint'),
        ramp(-5, 5, 146, 182, 'slope'),
        ...[152, 162, 172].flatMap(z => [ramp(-7, -5, z, z + 3, 'alcove'), ramp(5, 7, z, z + 3, 'alcove')]),
        box(-7, 7, 182, 188, TOP, 'checkpoint'),
        box(-5, 5, 215, 259, BELL_Y, 'bell'),
      ],
      obstacles: {
        turntable: [], sweeper: [], ball: [], carousel: [], rope: [],
        glove: [156, 172].map(z => ({ x: -3.2, z, y: DECK + (z - 146) * hill.slope })),
        melons: [{ period: 1.1, speed: 9.5, r: 0.7, z0: 146, z1: 182, dual: true }],
        geyser: geysers([190.6, 196, 201.4, 206.8, 212.2], TOP, 1, 1.6, -0.75),
        pad: steps.filter(s => s.i !== 3).map(s => ({ x: s.x, z: s.z, y: s.y, r: 2.1, offset: -0.8 * s.i })),
      },
      overheads: [
        // Beams over the far side of each gap: dive across, then stay sliding.
        ...[66.2, 81.2, 96.2].map(z => ({ kind: 'beam', x0: -6, x1: 6, z0: z, z1: z + 3, y: DECK, clear: 0.95, top: 3.4, ramp: false })),
        ...tunnels.map(([z0, z1]) => ({ kind: 'crawl', x0: -2.2, x1: 2.2, z0, z1, y: DECK, clear: 0.85, top: 3.4, ramp: false })),
      ],
      buttons: gates.map(g => ({ x: -1.2, y: DECK, z: g.z0 - 0.65, reach: 0 })),
      shutters: gates.map((g, i) => ({ x0: -2.2, x1: 2.2, z0: g.z0, z1: g.z1, y: DECK, top: 3.4, button: i })),
      gates: [[10, 0, 'grape'], [56, DECK, 'sun'], [101, DECK, 'grape'], [145, DECK, 'sun'], [186, TOP, 'grape']],
      walls: [],
      checkpoints: [
        [-2, spot(0, 0, 0)], [51, spot(0, DECK, 55)], [94, spot(0, DECK, 99.6)], [138, spot(0, DECK, 142)],
        [182, spot(0, TOP, 185)], [256, spot(0, BELL_Y, 257)],
      ],
      finish: { z: 256, bellZ: 257.6 },
      waypoints: {
        main: [
          way([[0, 9], ...steps.map(s => [s.x, s.z]), [0, 53], [0, 55]]),
          way([[0, 57.6], [0, 66, 1], [0, 72.6], [0, 81, 1], [0, 87.6], [0, 96, 1], [0, 99.6]]),
          way([[0, 102.5], [0, 110], [0, 116.6], [0, 119], [0, 126], [0, 134.1], [0, 137], [0, 142]]),
          way([[2.6, 147], [2.6, 156], [2.6, 164], [2.6, 172], [2.6, 180], [0, 185]]),
          way([[0, 187.5], [0, 190.6], [0, 196], [0, 201.4], [0, 206.8], [0, 212.2], [0, 218], [0, 240], [0, 259]]),
        ],
        risk: [
          // Straight down the middle, cutting the zigzag.
          way([[0, 9], ...steps.map(s => [s.x * 0.35, s.z]), [0, 53], [0, 55]]),
          way([[2.8, 57.6], [2.8, 66, 1], [2.8, 72.6], [2.8, 81, 1], [2.8, 87.6], [2.8, 96, 1], [0, 99.6]]),
          way([[0.6, 102.5], [0.6, 110], [0, 116.6], [0.6, 119], [0.6, 126], [0, 134.1], [0.6, 137], [0, 142]]),
          way([[0, 147], [0, 156], [0, 164], [0, 172], [0, 180], [0, 185]]),
          way([[0.6, 187.5], [0.6, 190.6], [0.6, 196], [0.6, 201.4], [0.6, 206.8], [0.6, 212.2], [0, 218], [0, 240], [0, 259]]),
        ],
      },
    };
  })();

  globalThis.DashTracks = Object.freeze({ classic, neon, storm });
})();
