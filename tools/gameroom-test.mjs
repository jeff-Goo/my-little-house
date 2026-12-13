// 内存模拟测试：只读 arcade/gameroom-decor.js，只用 Node 内置 assert / fs / vm。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../arcade/gameroom-decor.js', import.meta.url), 'utf8');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };

// 与 room.js 完全相同的矩阵数学，用来从模型矩阵算出包围盒
const mul = (a, b) => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
const translate = (x, y, z) => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]);
const scale = (x, y, z) => new Float32Array([x,0,0,0, 0,y,0,0, 0,0,z,0, 0,0,0,1]);
const rotX = a => new Float32Array([1,0,0,0, 0,Math.cos(a),Math.sin(a),0, 0,-Math.sin(a),Math.cos(a),0, 0,0,0,1]);
const rotY = a => new Float32Array([Math.cos(a),0,-Math.sin(a),0, 0,1,0,0, Math.sin(a),0,Math.cos(a),0, 0,0,0,1]);
const chain = (...m) => m.reduce(mul);
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
const CUBE = { kind: 'cube' }, QUAD = { kind: 'quad' };

function aabbOf(m, flat) {                 // QUAD 是 z = 0 的平面，CUBE 是单位立方体
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const x of [-.5, .5]) for (const y of [-.5, .5]) for (const z of flat ? [0] : [-.5, .5]) {
    const p = [0, 1, 2].map(r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]);
    p.forEach((v, i) => { lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v); });
  }
  return { lo, hi };
}

const WALL = 13.2, BACK = -11, FRONT_Z = 6, CEILING = 5;
function makeEnv(opts = {}) {
  const calls = [], paints = [];
  const ctx2d = new Proxy({}, {
    get: (t, k) => k in t ? t[k] : (k === 'createLinearGradient' || k === 'createRadialGradient'
      ? () => ({ addColorStop() {} }) : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const mq = { matches: !!opts.reduced };
  const env = {
    console, HALF_W: 12, WALL, BACK, FRONT_Z, CEILING, clock: 10, firstPerson: false,
    CUBE, QUAD, translate, scale, rotX, rotY, chain, mul, rgb,
    matchMedia: q => { assert.equal(q, '(prefers-reduced-motion: reduce)'); return mq; },
    box: (x, y, z, w, h, d, c, glow) => calls.push({ type: 'box', args: [x, y, z, w, h, d], color: c, glow,
      lo: [x - w / 2, y - h / 2, z - d / 2], hi: [x + w / 2, y + h / 2, z + d / 2] }),
    draw: (m, model, color, tex, glow = 0) => calls.push({ type: 'draw', mesh: m, model, color, tex, glow, ...aabbOf(model, m === QUAD) }),
    paint: (w, h, fn) => { fn(ctx2d, w, h); paints.push([w, h]); return { tex: paints.length }; },
  };
  vm.createContext(env);
  vm.runInContext(SRC + '\n;globalThis.__gd = gameRoomDecor;', env, { filename: 'gameroom-decor.js' });
  return { env, gd: env.__gd, calls, paints, mq };
}
const frame = (E, fn) => { E.calls.length = 0; fn(); return E.calls.slice(); };
const HEX = /^#[0-9a-f]{6}$/i;
const sig = calls => JSON.stringify(calls.map(c => [c.type, c.lo, c.hi, c.color, c.glow, c.tex && c.tex.tex]));

// 现有 6 台 + 「即将上线」槽位与第 3 批的预期位置
const MACHINES = [
  ...[-8, -4, 0, 4, 8].map(x => ({ x, z: -3.5 })),
  ...[-2, 2].map(x => ({ x, z: -8.5 })),
  ...[-4, 0, 4].map(x => ({ x, z: -8.5 })),
];
const overlap = (a, r) => a.lo[0] < r.x1 && a.hi[0] > r.x0 && a.lo[2] < r.z1 && a.hi[2] > r.z0;

console.log('gameroom-test');

// ------------------------------------------------------------------ 静态安全检查
test('源码无存储/网络/动态执行/全局按键/定时器', () => {
  assert.match(SRC, /^'use strict';/);
  assert.match(SRC, /\nconst gameRoomDecor = \(\(\) => \{/);
  for (const bad of [/localStorage/, /sessionStorage/, /indexedDB/, /\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/,
    /\beval\s*\(/, /\bFunction\s*\(/, /\bimport\s*\(/, /\brequire\s*\(/, /innerHTML/, /document\.cookie/,
    /setInterval/, /setTimeout/, /requestAnimationFrame/, /https?:/, /\bwindow\./, /addEventListener/,
    /\bonkey/, /keydown/, /\bAudio\b/, /navigator\./, /\bdocument\./, /sendBeacon/]) {
    assert.doesNotMatch(SRC, bad, 'forbidden: ' + bad);
  }
});
test('加载时零绘制、零纹理；接口齐全且冻结', () => {
  const E = makeEnv();
  assert.equal(E.paints.length, 0, '纹理惰性创建');
  assert.equal(E.calls.length, 0);
  for (const k of ['drawRoom', 'drawCeiling', 'celebrate', 'blocks', 'debug']) assert.equal(typeof E.gd[k], 'function');
  assert.ok(Object.isFrozen(E.gd) && Object.isFrozen(E.gd.beanbag));
  const d = E.gd.debug();
  assert.equal(d.textures, 0);
  assert.equal(d.celebrating, false);
  assert.deepEqual(Object.keys(d.drawBudget).sort(), ['ceiling', 'limit', 'room']);
});
test('三幅原创像素画：16×16，每个像素都在调色板里，颜色合法', () => {
  const { art } = makeEnv().gd.debug();
  assert.deepEqual(Object.values(art).map(a => a.title), ['小屋', '团子', '星星']);
  for (const a of Object.values(art)) {
    assert.equal(a.rows.length, 16, a.title);
    for (const row of a.rows) {
      assert.equal(row.length, 16, a.title + ' ' + row);
      for (const ch of row) assert.ok(ch === '.' || ch in a.pal, a.title + ' 未知像素 ' + ch);
    }
    for (const c of Object.values(a.pal)) assert.match(c, HEX);
  }
});

// ------------------------------------------------------------------ 绘制合法性
function checkCalls(calls, limit) {
  assert.ok(calls.length > 20, 'rich ' + calls.length);
  assert.ok(calls.length < limit, 'budget ' + calls.length);
  for (const c of calls) {
    assert.ok([...c.lo, ...c.hi].every(Number.isFinite), 'finite ' + JSON.stringify(c.lo));
    assert.ok(c.glow === undefined || (c.glow >= 0 && c.glow <= 1), 'glow ' + c.glow);
    if (c.type === 'box') {
      assert.match(c.color, HEX);
      assert.ok(c.args.slice(3).every(v => v > 0), 'positive size');
    } else {
      assert.ok(c.mesh === CUBE || c.mesh === QUAD);
      if (c.tex) assert.ok(c.tex.tex >= 1);
      else assert.ok(c.color.length === 3 && c.color.every(v => Number.isFinite(v) && v >= 0 && v <= 1), 'rgb');
    }
    // 在房间之内（墙体本身可以略微嵌进墙厚）
    assert.ok(c.lo[0] >= -WALL - 0.45 && c.hi[0] <= WALL + 0.01, 'x ' + c.lo + '..' + c.hi);
    assert.ok(c.lo[2] >= BACK - 0.45 && c.hi[2] <= FRONT_Z + 0.01, 'z ' + c.lo + '..' + c.hi);
    assert.ok(c.lo[1] >= -0.25 && c.hi[1] <= CEILING + 0.25, 'y ' + c.lo + '..' + c.hi);
  }
}
test('drawRoom / drawCeiling：普通、庆祝、减少动效下都合法且开销受控 (< 260)', () => {
  for (const reduced of [false, true]) for (const party of [false, true]) {
    const E = makeEnv({ reduced });
    if (party) E.gd.celebrate();
    for (const t of [10, 11.3, 13.7, 17.9]) {
      E.env.clock = t;
      checkCalls(frame(E, E.gd.drawRoom), 260);
      checkCalls(frame(E, E.gd.drawCeiling), 260);
      const b = E.gd.debug().drawBudget;
      assert.ok(b.room > 0 && b.room < 260 && b.ceiling > 0 && b.ceiling < 260);
    }
    const both = frame(E, () => { E.gd.drawRoom(); E.gd.drawCeiling(); });
    assert.ok(both.length < 260, '整间房 + 天花板 ' + both.length);
  }
});
test('绘制计数与 debug().drawBudget 一致', () => {
  const E = makeEnv();
  assert.equal(frame(E, E.gd.drawRoom).length, E.gd.debug().drawBudget.room);
  assert.equal(frame(E, E.gd.drawCeiling).length, E.gd.debug().drawBudget.ceiling);
});
test('纹理惰性：每张纹理只 paint 一次，之后每帧复用', () => {
  const E = makeEnv();
  for (let f = 0; f < 240; f++) { E.env.clock = 10 + f / 60; E.gd.drawRoom(); }
  const roomTex = E.paints.length;
  assert.equal(roomTex, 7, 'floor/north/west/sign + 三幅画');
  assert.equal(E.gd.debug().textures, 7);
  for (let f = 0; f < 120; f++) { E.gd.drawRoom(); E.gd.drawCeiling(); E.gd.celebrate(); }
  assert.equal(E.paints.length, 8, '+ 星空天花板');
  assert.deepEqual([...E.gd.debug().textureNames].sort(), ['dango', 'floor', 'house', 'north', 'sign', 'sky', 'star', 'west']);
  // 地板纹理与房间比例一致
  assert.deepEqual(E.paints[0], [1024, Math.round(1024 * 17 / 26.4)]);
});
test('第三人称可见：墙面壁画、霓虹招牌、三幅挂画、发光灯带', () => {
  const E = makeEnv();
  const b = frame(E, E.gd.drawRoom);
  const textured = b.filter(c => c.tex);
  assert.equal(textured.length, 1 + 2 + 1 + 3, '地板 + 两面壁画 + 招牌 + 三幅画');
  assert.ok(b.filter(c => c.glow === 1).length >= 10, '有足够的发光元素');
  // 三幅画：北墙两侧各一幅（避开招牌），西墙一幅
  const pics = textured.filter(c => Math.abs((c.hi[1] - c.lo[1]) - 2.34) < 1e-4);
  assert.equal(pics.length, 3);
  const north = pics.filter(c => c.lo[2] < BACK + 0.2), west = pics.filter(c => c.lo[0] < -WALL + 0.4);
  assert.equal(north.length, 2); assert.equal(west.length, 1);
  for (const p of north) assert.ok(p.lo[0] > 5 || p.hi[0] < -5, '不在招牌后');
  // 不画南墙、不画实心天花板（第三人称镜头不被挡）
  assert.equal(b.filter(c => c.lo[2] > FRONT_Z - 0.5 && c.hi[0] - c.lo[0] > 3 && c.hi[1] - c.lo[1] > 1).length, 0, 'no south wall');
  assert.equal(b.filter(c => c.lo[1] >= CEILING - 0.05 && (c.hi[0] - c.lo[0]) > 5).length, 0, 'no ceiling');
});

// ------------------------------------------------------------------ 动效 / 减少动效
test('普通模式会呼吸闪烁；prefers-reduced-motion 时完全静止', () => {
  const E = makeEnv();
  E.env.clock = 10; const a = sig(frame(E, E.gd.drawRoom)), ac = sig(frame(E, E.gd.drawCeiling));
  E.env.clock = 11.7; const b = sig(frame(E, E.gd.drawRoom)), bc = sig(frame(E, E.gd.drawCeiling));
  assert.notEqual(a, b); assert.notEqual(ac, bc);
  E.mq.matches = true;                                   // 运行中切换系统设置也立即生效
  assert.equal(E.gd.debug().reducedMotion, true);
  E.env.clock = 20; const r1 = sig(frame(E, E.gd.drawRoom)), c1 = sig(frame(E, E.gd.drawCeiling));
  E.env.clock = 23.4; const r2 = sig(frame(E, E.gd.drawRoom)), c2 = sig(frame(E, E.gd.drawCeiling));
  assert.equal(r1, r2); assert.equal(c1, c2);
  // 减少动效 + 庆祝：静态的金色欢庆，不闪、不画流星
  E.gd.celebrate(8);
  E.env.clock = 24; const p1 = frame(E, E.gd.drawRoom), q1 = frame(E, E.gd.drawCeiling);
  E.env.clock = 27.3; const p2 = frame(E, E.gd.drawRoom), q2 = frame(E, E.gd.drawCeiling);
  assert.equal(sig(p1), sig(p2)); assert.equal(sig(q1), sig(q2));
  assert.equal(q1.length, JSON.parse(c1).length, '无流星');
  assert.ok(p1.filter(c => c.color === '#ffd86b' && c.glow === 1).length >= 20, '金色欢庆');
  assert.notEqual(sig(p1), r1, '庆祝时与平时不同');
});
test('celebrate()：触发、持续时间、过期与参数夹取', () => {
  const E = makeEnv();
  E.env.clock = 100;
  const calm = frame(E, E.gd.drawCeiling).length;
  assert.equal(E.gd.celebrate(), true);
  assert.equal(E.gd.debug().celebrating, true);
  assert.equal(E.gd.debug().celebrateLeft, 8);
  E.env.clock = 104;
  const party = frame(E, E.gd.drawCeiling);
  assert.equal(party.length, calm + 9, '三颗流星');
  const glowRoom = frame(E, E.gd.drawRoom).filter(c => c.glow === 1).length;
  E.env.clock = 107.99;
  assert.equal(E.gd.debug().celebrating, true);
  E.env.clock = 108;
  assert.equal(E.gd.debug().celebrating, false, '8 秒后结束');
  assert.equal(frame(E, E.gd.drawCeiling).length, calm);
  assert.ok(frame(E, E.gd.drawRoom).filter(c => c.glow === 1).length < glowRoom, '平时没那么亮');
  E.gd.celebrate(3); E.env.clock = 110.9; assert.equal(E.gd.debug().celebrating, true);
  E.env.clock = 111; assert.equal(E.gd.debug().celebrating, false);
  E.gd.celebrate(9999); assert.equal(E.gd.debug().celebrateLeft, 30, '上限 30 秒');
  E.gd.celebrate(-5); assert.equal(E.gd.debug().celebrateLeft, .5, '下限 0.5 秒');
  E.gd.celebrate('oops'); assert.equal(E.gd.debug().celebrateLeft, 8);
  E.gd.celebrate(NaN); assert.equal(E.gd.debug().celebrateLeft, 8);
  E.env.clock = 50; assert.equal(E.gd.debug().celebrating, false, 'clock 回退时作废');
});

// ------------------------------------------------------------------ 碰撞与动线
test('blocks()：豆袋与仙人掌会挡，街机站位 / 通道 / 门洞全部畅通', () => {
  const { gd } = makeEnv();
  const bb = gd.beanbag;
  assert.ok(gd.blocks(bb.x, bb.z));
  assert.ok(gd.blocks(gd.debug().cactus.x, gd.debug().cactus.z));
  assert.equal(gd.blocks(NaN, 0), false);
  assert.equal(gd.blocks(0, Infinity), false);
  // 每台街机（含第 3 批）前方站位半径 1.2 内都不被挡
  for (const m of MACHINES) for (let a = 0; a < 16; a++) for (const r of [0, .6, 1.2]) {
    const x = m.x + Math.cos(a / 16 * Math.PI * 2) * r, z = m.z + 1.4 + Math.sin(a / 16 * Math.PI * 2) * r;
    assert.equal(gd.blocks(x, z), false, `stand ${m.x},${m.z} @ ${x.toFixed(2)},${z.toFixed(2)}`);
  }
  const free = (x0, x1, z0, z1, name) => {
    for (let x = x0; x <= x1 + 1e-9; x += .1) for (let z = z0; z <= z1 + 1e-9; z += .1)
      assert.equal(gd.blocks(x, z), false, `${name} @ ${x.toFixed(2)},${z.toFixed(2)}`);
  };
  free(WALL - 2.5, WALL, -2.5, 2.5, '东侧门洞');
  free(-1.2, 1.2, -2.4, 5.4, '中央通道');
  free(-12.6, 12.6, -7.3, -4.6, '两排之间');
  free(-12.6, 12.6, -2.4, 5.4, '前厅');
  free(-12.6, -9.4, -7.3, 5.4, '西侧走道');
});
test('豆袋沙发：在房间内、可走到跟前、坐向房间', () => {
  const { gd } = makeEnv();
  const bb = gd.beanbag;
  assert.ok(Number.isFinite(bb.x) && Number.isFinite(bb.z));
  assert.ok(bb.x - 1 > -WALL + 0.2 && bb.x + 1 < -5.5, 'x 在西侧、远离第 2 排街机');
  assert.ok(bb.z - 0.9 > BACK && bb.z + 1.1 < -7.4, 'z 在北墙与两排通道之间');
  assert.equal(bb.face, 0);
  assert.equal(gd.blocks(bb.x, bb.z + 1.3), false, '正前方可以站人');
  for (const m of MACHINES) assert.ok(Math.hypot(bb.x - m.x, bb.z - m.z) > 4, '离街机足够远');
});
test('几何动线：画出来的实物不压站位、不进门洞、不挡通道；家具都有碰撞', () => {
  const zones = [
    ...MACHINES.map(m => ({ name: `stand ${m.x},${m.z}`, x0: m.x - 1.1, x1: m.x + 1.1, z0: m.z + .7, z1: m.z + 2.3 })),
    { name: '中央通道', x0: -1.2, x1: 1.2, z0: -2.4, z1: 5.4 },
    { name: '两排之间', x0: -12.5, x1: 12.5, z0: -7.3, z1: -4.6 },
    { name: '西侧走道', x0: -12.5, x1: -9.5, z0: -7.3, z1: 5.4 },
    { name: '前厅', x0: -12.5, x1: 12.5, z0: -2.4, z1: 5.4 },
  ];
  const door = { x0: WALL - 2.5, x1: WALL, z0: -2.5, z1: 2.5 };
  for (const reduced of [false, true]) for (const party of [false, true]) {
    const E = makeEnv({ reduced });
    if (party) E.gd.celebrate(30);
    for (const t of [10, 12.2, 19.5, 31]) {
      E.env.clock = t;
      const all = frame(E, () => { E.gd.drawRoom(); E.gd.drawCeiling(); });
      for (const c of all) {
        const solid = c.hi[1] > 0.05;
        if (!solid) continue;
        if (overlap(c, door)) assert.ok(c.lo[1] >= 4, '门洞 ' + JSON.stringify([c.lo, c.hi]));
        if (c.lo[1] >= 3.5) continue;                         // 头顶以上（吊灯、天花板星星）
        for (const z of zones) assert.ok(!overlap(c, z), z.name + ' ' + JSON.stringify([c.lo, c.hi]));
        const wallMounted = c.lo[0] <= -WALL + 0.45 || c.lo[2] <= BACK + 0.45;
        if (!wallMounted && c.lo[1] < 2.2) {
          const cx = (c.lo[0] + c.hi[0]) / 2, cz = (c.lo[2] + c.hi[2]) / 2;
          assert.ok(E.gd.blocks(cx, cz), '家具应有碰撞 ' + JSON.stringify([c.lo, c.hi]));
        }
      }
    }
  }
});
test('天花板只给第一人称：东墙灯带绕开门洞，吊灯高于街机', () => {
  const E = makeEnv();
  const c = frame(E, E.gd.drawCeiling);
  assert.ok(c.every(k => k.lo[1] >= 3.9), '全部在头顶');
  const east = c.filter(k => k.lo[0] > WALL - 0.5);
  assert.equal(east.length, 2);
  for (const k of east) assert.ok(k.hi[2] <= -2.5 || k.lo[2] >= 2.5);
  assert.equal(c.filter(k => k.tex).length, 1, '一张星空纹理');
});

console.log(`全部通过：${passed} 项`);
