/* Twelve original chapters of the Elemental Temple as plain data, with unlock and medal rules.
   Tiles are 30×17; y grows downward; rows 15-16 are the ground. Formats:
     fire/ice [x, floor] · exits { fire:[x, floor], ice:[x, floor] } · blocks [x, y, w, h]
     pools [tile, x, width, row=15] · ledges [tile, x, y, width]   (tiles: L W M I i F)
     gems [element, x, y] · plates/levers [x, floor, channel] · gates [x, y, height, powered, holdSeconds]
     lifts [x, width, lowY, highY, powered] · fans [x, width, base, top, powered, strong]
     crates [x, floor] · mirrors [x, y, angle 0..3, turnable] · emitters [x, y, direction 0..7, powered]
     detectors [x, y, channel, colour] · portals [[x, y, facing], [x, y, facing]] (0 east, 4 west)
   `solution` is the pilot script (see physics.js) that proves the chapter; `time` is how long it takes. */
(() => {
  'use strict';
  const THEMES = Object.freeze([
    { id: 'forest', name: '森林' }, { id: 'light', name: '光棱' }, { id: 'wind', name: '风冰' }, { id: 'crystal', name: '水晶' },
  ].map(Object.freeze));

  const LEVELS = [
    // ------------------------------------------------------------ 森林
    { name: '初燃之门', idea: '三种水池、宝石与双门', coop: '两条路线交叉两次',
      tip: '火人能踩熔岩，冰人能踩水面；绿色毒沼谁都不能碰。上层的门在对方那一侧。',
      fire: [2, 15], ice: [27, 15], exits: { fire: [10, 11], ice: [19, 11] },
      blocks: [[8, 11, 14, 1], [4, 13, 2, 2], [24, 13, 2, 2]], pools: [['L', 9, 1], ['M', 15, 1], ['W', 19, 1]],
      gems: [['fire', 9, 14], ['ice', 19, 14], ['fire', 13, 10], ['ice', 16, 10]],
      solution: [
        ['go', 'fire', 22.6], ['hop', 'fire', 24.9], ['hop', 'fire', 21.2], ['go', 'ice', 7.2], ['hop', 'ice', 5.1], ['hop', 'ice', 8.6],
        ['go', 'fire', 10.5], ['go', 'ice', 19.5],
      ] },
    { name: '藤蔓石闸', idea: '踩住压板', coop: '接力：互相为对方开门',
      tip: '一个人踩住压板，另一个过门；过去后踩住门这边的压板，把同伴接过来。',
      fire: [3, 15], ice: [2, 15], exits: { fire: [25, 15], ice: [27, 15] },
      blocks: [[10, 1, 1, 11], [19, 1, 1, 11]], pools: [['W', 4, 2], ['M', 14, 1], ['L', 23, 2]],
      plates: [[7, 15, 'A'], [13, 15, 'A'], [16, 15, 'B'], [22, 15, 'B']], gates: [[10, 12, 3, 'A'], [19, 12, 3, 'B']],
      gems: [['ice', 5, 14], ['fire', 14, 13], ['ice', 14, 12], ['fire', 23, 14]],
      solution: [
        ['go', 'fire', 7.5], ['go', 'ice', 13.5], ['go', 'fire', 16.5], ['go', 'ice', 22.5], ['go', 'fire', 25.5], ['go', 'ice', 27.5],
      ] },
    { name: '双生升降台', idea: '升降台、木箱与拉杆', coop: '用木箱代替同伴踩住压板',
      tip: '把木箱推上压板让石门常开。按 S / ↓ 扳拉杆；第二座升降台要有人踩住压板才会上升。',
      fire: [3, 15], ice: [2, 15], exits: { fire: [27, 5], ice: [28, 5] },
      blocks: [[12, 1, 1, 11], [18, 9, 11, 6], [25, 5, 4, 1]], crates: [[6, 15]],
      plates: [[9, 15, 'A'], [27, 9, 'D'], [26, 5, 'D']], levers: [[13, 15, 'C'], [20, 9, 'C']],
      gates: [[12, 12, 3, 'A']], lifts: [[15, 3, 15, 9, 'C'], [22, 3, 9, 5, 'D']],
      gems: [['fire', 9, 12], ['ice', 16, 11], ['fire', 23, 6], ['ice', 23, 7]],
      solution: [
        ['push', 'fire', 0, 8.95], ['go', 'ice', 16.5], ['go', 'fire', 13.5], ['use', 'fire'], ['wait', 'lift', 0, 'high'],
        ['go', 'ice', 20.5], ['use', 'ice'], ['wait', 'lift', 0, 'low'], ['go', 'fire', 16.5], ['use', 'ice'], ['wait', 'lift', 0, 'high'],
        ['go', 'fire', 23.5], ['go', 'ice', 27.5], ['wait', 'lift', 1, 'high'], ['go', 'fire', 26.5],
        ['go', 'ice', 20.5], ['go', 'fire', 25.3], ['wait', 'lift', 1, 'low'], ['go', 'ice', 23.5], ['go', 'fire', 26.5],
        ['wait', 'lift', 1, 'high'], ['go', 'ice', 28.5], ['go', 'fire', 27.5],
      ] },
    // ------------------------------------------------------------ 光棱
    { name: '第一束光', idea: '镜子与感光石', coop: '一人转镜，一人看光落在哪里',
      tip: '站在镜子旁按 S / ↓ 转动 45°。把光束折上高处，再折向感光石，石门就开了。',
      fire: [3, 15], ice: [2, 15], exits: { fire: [25, 15], ice: [27, 15] },
      blocks: [[5, 13, 2, 2], [9, 11, 3, 1], [14, 9, 2, 1], [16, 7, 2, 1], [11, 5, 3, 1], [22, 1, 1, 11]],
      emitters: [[1, 10, 0]], mirrors: [[10, 10, 2], [10, 4, 1]], detectors: [[20, 4, 'A']], gates: [[22, 12, 3, 'A']],
      gems: [['fire', 6, 12], ['ice', 17, 6], ['ice', 12, 4], ['fire', 24, 14]],
      solution: [
        ['go', 'fire', 3.6], ['hop', 'fire', 6.2], ['hop', 'fire', 10.3], ['use', 'fire'],
        ['go', 'ice', 3.6], ['hop', 'ice', 5.8], ['walk', 'ice', 6.4], ['hop', 'ice', 10], ['walk', 'ice', 11.6], ['hop', 'ice', 14.8],
        ['walk', 'ice', 15.4], ['hop', 'ice', 17], ['walk', 'ice', 16.4], ['hop', 'ice', 12.6],
        ['go', 'ice', 11.3], ['use', 'ice'], ['use', 'ice'], ['wait', 'gate', 0],
        ['go', 'fire', 25.5], ['go', 'ice', 27.5],
      ] },
    { name: '折光回廊', idea: '两道光束与延时石门', coop: '木箱要挡住一道光，却不能挡住另一道',
      tip: '下面那道光让第一扇门紧闭；另一道光要踩住压板才会亮起，石门在熄灭 3 秒后关上。',
      fire: [3, 15], ice: [2, 15], exits: { fire: [25, 15], ice: [27, 15] },
      blocks: [[7, 13, 2, 2], [11, 13, 1, 2], [12, 12, 2, 1], [18, 1, 1, 11], [22, 1, 1, 11]], crates: [[8, 13]],
      emitters: [[13, 14, 4], [1, 11, 0, 'P']], mirrors: [[14, 11, 0]], detectors: [[3, 14, 'N'], [14, 14, 'T']],
      plates: [[16, 15, 'P']], gates: [[18, 12, 3, '!N'], [22, 12, 3, 'T', 3]],
      gems: [['fire', 7, 12], ['ice', 12, 11], ['fire', 20, 14], ['ice', 24, 14]],
      solution: [
        ['go', 'fire', 5], ['hop', 'fire', 7.35], ['push', 'fire', 0, 9], ['wait', 'gate', 0],
        ['go', 'ice', 10.5], ['hop', 'ice', 11.5], ['hop', 'ice', 13.45], ['use', 'ice'],
        ['go', 'fire', 16.5], ['wait', 'gate', 1], ['go', 'ice', 27.5], ['go', 'fire', 25.5],
      ] },
    { name: '日月棱镜', idea: '染色感光石', coop: '火人把光染红，冰人把光染蓝',
      tip: '红色感光石只认红光，蓝色只认蓝光。身体挡在光里，光就染上你的颜色。',
      fire: [3, 15], ice: [2, 15], exits: { fire: [25, 15], ice: [27, 15] },
      blocks: [[10, 1, 1, 11], [22, 1, 1, 11], [18, 13, 2, 2], [15, 11, 2, 1], [13, 9, 2, 1]],
      emitters: [[1, 14, 0], [11, 8, 0]], mirrors: [[12, 8, 0]], detectors: [[9, 14, 'R', 'fire'], [12, 14, 'B', 'ice']],
      plates: [[15, 15, 'R'], [24, 15, 'B']], gates: [[10, 12, 3, 'R', 2], [22, 12, 3, 'B', 2]],
      gems: [['ice', 7, 14], ['fire', 18, 12], ['fire', 13, 8], ['ice', 26, 14]],
      solution: [
        ['go', 'fire', 5.5], ['wait', 'gate', 0], ['go', 'ice', 15.5],
        ['go', 'fire', 17], ['go', 'fire', 18.8], ['hop', 'fire', 16.2], ['hop', 'fire', 13.7], ['use', 'fire'],
        ['walk', 'fire', 20.8], ['go', 'ice', 12.5], ['wait', 'gate', 1], ['go', 'fire', 24.5], ['go', 'ice', 27.5], ['go', 'fire', 25.5],
      ] },
    // ------------------------------------------------------------ 风冰
    { name: '升风井', idea: '风扇气流', coop: '一人踩板开风，另一人乘风',
      tip: '风把人托上高处。木箱会堵住气流：先把它推开，再扳风扇的拉杆。',
      fire: [3, 15], ice: [2, 15], exits: { fire: [25, 3], ice: [27, 3] },
      blocks: [[14, 7, 15, 1], [24, 3, 5, 1]], crates: [[22, 7]],
      fans: [[12, 2, 15, 6, 'A'], [22, 1, 7, 2, 'B']], plates: [[8, 15, 'A'], [17, 7, 'A']], levers: [[20, 7, 'B']],
      gems: [['ice', 12, 9], ['fire', 13, 8], ['fire', 22, 4], ['ice', 22, 3]],
      solution: [
        ['go', 'fire', 8.5], ['go', 'ice', 10.5], ['rise', 'ice', 6, 13], ['go', 'ice', 17.5],
        ['go', 'fire', 11], ['rise', 'fire', 6, 13], ['go', 'fire', 18.8], ['push', 'fire', 0, 24.2],
        ['walk', 'fire', 20.5], ['use', 'fire'],
        ['walk', 'ice', 20.8], ['rise', 'ice', 2.6, 22.6], ['go', 'ice', 27.5], ['rise', 'fire', 2.6, 22.6], ['go', 'fire', 25.5],
      ] },
    { name: '薄冰栈道', idea: '打滑与融化的冰台', coop: '冰人铺路，火人必须最后过',
      tip: '冰人走近就把化掉的冰台重新冻上。火人踩过的冰 1.2 秒后融化，不能停。',
      fire: [2, 12], ice: [1, 12], exits: { fire: [27, 12], ice: [28, 12] },
      blocks: [[1, 12, 5, 3], [14, 12, 2, 3], [24, 12, 5, 3], [20, 1, 1, 8]], pools: [['M', 6, 8], ['M', 16, 8]],
      ledges: [['i', 6, 12, 8], ['i', 16, 12, 8]], plates: [[3, 12, 'A'], [25, 12, 'A']], gates: [[20, 9, 3, 'A']],
      gems: [['ice', 10, 11], ['fire', 13, 10], ['ice', 18, 11], ['fire', 22, 11]],
      solution: [
        ['go', 'fire', 3.5], ['walk', 'ice', 25.5], ['walk', 'fire', 11.8], ['hop', 'fire', 14.9], ['walk', 'fire', 27.5],
        ['walk', 'ice', 28.5],
      ] },
    { name: '霜炉风暴', idea: '强风、冰台与升降台', coop: '化掉冰台，让木箱落进风口',
      tip: '强风让人过不了矮门。浮到冰台下面把它烤化，木箱就会掉进风口堵住气流。',
      fire: [3, 15], ice: [2, 15], exits: { fire: [25, 9], ice: [27, 9] },
      blocks: [[14, 1, 1, 13], [22, 9, 7, 6]], ledges: [['I', 13, 10, 1], ['.', 13, 15, 1]], crates: [[13, 10]],
      fans: [[13, 1, 16, 9, '', true]], pools: [['W', 17, 2]], lifts: [[19, 3, 15, 9, 'C']], levers: [[21, 15, 'C'], [24, 9, 'C']],
      gems: [['fire', 13, 11], ['ice', 17, 14], ['ice', 19, 11], ['fire', 20, 11]],
      solution: [
        ['go', 'fire', 11], ['rise', 'fire', 12.1, 13.5], ['wait', 'sec', 1.6], ['walk', 'fire', 11], ['wait', 'crate', 0, 13, 15],
        ['go', 'ice', 19.6], ['go', 'fire', 20.8], ['use', 'fire'], ['wait', 'lift', 0, 'high'],
        ['go', 'ice', 27.5], ['go', 'fire', 25.5],
      ] },
    // ------------------------------------------------------------ 水晶
    { name: '双色传送', idea: '成对的传送门', coop: '把木箱送到同伴那一边',
      tip: '迎着门面走进去，从另一扇出来。自己过不去的门，可以让同伴的木箱替你打开。',
      fire: [7, 15], ice: [17, 15], exits: { fire: [2, 15], ice: [27, 15] },
      blocks: [[15, 1, 1, 14], [5, 1, 1, 11], [24, 1, 1, 11], [10, 13, 1, 2], [12, 11, 3, 1], [16, 11, 3, 1]],
      portals: [[[14, 14, 4], [18, 14, 0]], [[14, 10, 4], [16, 10, 0]]], crates: [[13, 15]],
      plates: [[22, 15, 'A'], [8, 15, 'B']], gates: [[5, 12, 3, 'A'], [24, 12, 3, 'B']],
      gems: [['ice', 12, 10], ['fire', 17, 10], ['fire', 3, 14], ['ice', 26, 14]],
      solution: [
        ['go', 'fire', 12.5], ['push', 'fire', 0, 16], ['push', 'ice', 0, 21.9],
        ['enter', 'ice', 12], ['walk', 'ice', 11.6], ['hop', 'ice', 10.5], ['hop', 'ice', 12.6], ['walk', 'ice', 17.5],
        ['walk', 'ice', 19.6], ['go', 'ice', 20.5],
        ['go', 'fire', 11.6], ['hop', 'fire', 10.5], ['hop', 'fire', 12.6], ['walk', 'fire', 17.5], ['walk', 'fire', 11.5],
        ['go', 'fire', 8.5], ['go', 'ice', 27.5], ['go', 'fire', 2.5],
      ] },
    { name: '光门迷宫', idea: '光束穿过传送门', coop: '转动这间房的镜子，点亮那间房',
      tip: '光也能走传送门。两面镜子分在墙的两侧，要两个人各转一面。',
      fire: [10, 15], ice: [21, 15], exits: { fire: [2, 15], ice: [27, 15] },
      blocks: [[15, 1, 1, 14], [3, 1, 1, 11], [25, 1, 1, 11], [7, 13, 1, 2], [8, 11, 2, 1], [10, 10, 2, 1],
        [18, 13, 1, 2], [19, 11, 1, 1], [20, 10, 2, 1]],
      portals: [[[14, 9, 4], [16, 9, 0]], [[14, 14, 4], [16, 14, 0]]],
      emitters: [[4, 9, 0]], mirrors: [[12, 9, 3], [22, 9, 0]], detectors: [[22, 14, 'A']],
      plates: [[6, 15, 'B']], gates: [[3, 12, 3, 'A'], [25, 12, 3, 'B']],
      gems: [['ice', 13, 14], ['fire', 17, 14], ['fire', 11, 9], ['ice', 20, 9]],
      solution: [
        ['go', 'fire', 6.4], ['hop', 'fire', 7.5], ['hop', 'fire', 9], ['hop', 'fire', 11], ['walk', 'fire', 11.65], ['use', 'fire'],
        ['go', 'ice', 19.6], ['hop', 'ice', 18.5], ['hop', 'ice', 19.5], ['hop', 'ice', 21], ['walk', 'ice', 21.6], ['use', 'ice'], ['wait', 'lit', 0],
        ['go', 'fire', 17.5], ['enter', 'fire', 14], ['go', 'ice', 13.5], ['enter', 'ice', 17],
        ['go', 'fire', 6.5], ['go', 'ice', 27.5], ['go', 'fire', 2.5],
      ] },
    { name: '元素圣殿', idea: '终章三幕', coop: '学过的机关各用一次，最后一起进门',
      tip: '木箱开门，冰桥过河，拉杆起风；转镜点亮远处的石头，再一起升上传送门。',
      fire: [2, 15], ice: [3, 15], exits: { fire: [16, 4], ice: [18, 4] },
      blocks: [[9, 1, 1, 11], [20, 1, 1, 3], [22, 8, 7, 1], [10, 4, 10, 1]], pools: [['W', 11, 5], ['M', 19, 1]],
      crates: [[5, 15]], plates: [[7, 15, 'A']], levers: [[17, 15, 'F'], [25, 8, 'H']], fans: [[21, 1, 15, 6, 'F']],
      lifts: [[26, 3, 8, 5, 'H']], portals: [[[28, 4, 4], [10, 3, 0]]], emitters: [[24, 1, 2]], mirrors: [[24, 7, 2]],
      detectors: [[12, 7, 'G']], gates: [[9, 12, 3, 'A'], [13, 1, 3, 'G']],
      gems: [['ice', 13, 14], ['fire', 21, 9], ['ice', 23, 7], ['fire', 15, 3]],
      solution: [
        ['push', 'fire', 0, 6.95], ['go', 'ice', 17.5], ['go', 'fire', 16.65], ['use', 'ice'],
        ['go', 'ice', 20.5], ['rise', 'ice', 7, 21.5], ['go', 'ice', 23.8], ['go', 'fire', 20.5], ['rise', 'fire', 7, 21.5], ['go', 'fire', 22.6],
        ['use', 'ice'], ['wait', 'lit', 0], ['go', 'ice', 27.4], ['go', 'fire', 26.4], ['use', 'fire'], ['wait', 'lift', 0, 'high'],
        ['enter', 'ice', 28.6], ['go', 'ice', 18.5], ['enter', 'fire', 28.6], ['go', 'fire', 16.5],
      ] },
  ];

  // Play time of each solution in seconds; par is 1.35 of it (the test holds these to the real runs).
  const TIMES = [14.23, 10.57, 23.77, 13.73, 11.55, 13.73, 15.13, 10.2, 14.43, 13.77, 14.33, 18.58];
  const PAR_FACTOR = 1.35;
  const POINTS = Object.freeze({ B: 1, A: 2, S: 3 });
  const levels = Object.freeze(LEVELS.map((l, i) => Object.freeze({ ...l, theme: THEMES[Math.floor(i / 3)].id,
    time: TIMES[i] || 0, par: Math.round((TIMES[i] || 0) * PAR_FACTOR * 10) / 10 })));
  // `done[i]` is truthy once chapter i has been cleared. Chapters open in order; a theme's last one
  // also needs both of the theme's earlier chapters.
  const unlocked = (done, i) => i === 0 || (i > 0 && i < levels.length && !!done[i - 1] && (i % 3 !== 2 || !!done[i - 2]));
  const score = medals => medals.reduce((sum, m) => sum + (POINTS[m] || 0), 0);

  globalThis.FireIceCourse = Object.freeze({ THEMES, LEVELS: levels, PAR_FACTOR, POINTS, unlocked, score });
})();
