// Offline unit tests for arcade/plotter.js and arcade/plotter-files.js. Reads the two modules only; never writes files.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const MS = 5000; // safety net against hangs only; no test depends on speed
const src = await readFile(new URL('../arcade/plotter.js', import.meta.url), 'utf8');
const filesSrc = await readFile(new URL('../arcade/plotter-files.js', import.meta.url), 'utf8');
const ctx = vm.createContext({});
vm.runInContext(src + '\n;globalThis.__api={compile:plotter.compile,open:plotter.open};', ctx, { timeout: MS, filename: 'plotter.js' });

const J = v => JSON.parse(JSON.stringify(v)); // normalise objects across realms
let groups = 0, checks = 0;
function group(name, fn) { fn(); groups++; console.log(`PASS ${name}`); }
function run(text) {
  ctx.__in = text;
  try { return J(vm.runInContext('__api.compile(__in)', ctx, { timeout: MS })); } finally { delete ctx.__in; }
}
function ok(text, expected) { const got = run(text); assert.deepEqual(got, J(expected), JSON.stringify(text)); checks++; return got; }
function len(text, n) { const got = run(text); assert.equal(got.length, n, JSON.stringify(text)); checks++; return got; }
function bad(text, line, part) {
  let e = null;
  try { run(text); } catch (x) { e = x; }
  assert.ok(e, `应当报错：${JSON.stringify(text).slice(0, 80)}`);
  assert.equal(e.line, line, `行号错误：${e.message}`);
  assert.match(e.message, new RegExp(`^第 ${line} 行：`));
  if (part) assert.ok(e.message.includes(part), `「${part}」不在：${e.message}`);
  checks++;
}
const o = (op, value, line) => ({ op, value, line });
const nest = (n, inner, c = 2) => [...Array(n).fill(`重复 ${c}`), ...[].concat(inner), ...Array(n).fill('结束')].join('\n');

group('isolation', () => {
  assert.equal(vm.runInContext('typeof document+typeof window+typeof require+typeof process', ctx), 'undefined'.repeat(4));
  assert.equal(vm.runInContext('typeof __api.compile+typeof __api.open', ctx), 'functionfunction');
  checks += 2;
});

group('syntax', () => {
  ok('', []); ok('  \n\t\n', []); ok('# 注释\n// 注释\n   # 缩进注释\n#5fb59a', []);
  ok('前进 10', [o('forward', 10, 1)]);
  ok('  右转 90  \n左转 45\n抬笔\n落笔\n前进\t\t7', [o('right', 90, 1), o('left', 45, 2), o('penup', null, 3), o('pendown', null, 4), o('forward', 7, 5)]);
  ok('重复 2\n  前进 1\n结束', [o('forward', 1, 2), o('forward', 1, 2)]);
});

group('line numbers and CRLF', () => {
  ok('# a\r\n\r\n前进 5\r右转 9\n左转 1\r\n', [o('forward', 5, 3), o('right', 9, 4), o('left', 1, 5)]);
  ok('\n\r前进 1', [o('forward', 1, 3)]);
  bad('前进 1\r\n\r\n飞 3', 3, '「飞」'); bad('前进 1\r\r\n前进 x', 3, '「x」');
  bad('重复 2\r\n前进 1', 1, '缺少'); bad('前进 1\n结束', 2, '多余的「结束」');
  bad('重复 2\n重复 3\n结束', 1, '缺少'); bad('重复 2\n结束\n结束', 3, '多余的「结束」');
});

group('rejected commands', () => {
  for (const s of ['飞 3', 'forward 10', '前进10', '前進 10', 'FORWARD 1', '重复4']) bad(s, 1, '不认识的指令');
  bad('重复 2\n  跳 1\n结束', 2, '「跳」');
  for (const s of ['前进 1 2', '颜色 #fff #000', '前进 1 # 注释']) bad(s, 1, '多余内容');
  for (const s of ['抬笔 1', '落笔 x', '结束 1']) bad(s, 1, '不需要参数');
  for (const s of ['前进', '右转', '左转', '重复']) bad(s, 1, '需要一个数字');
});

group('values, decimals and ranges', () => {
  for (const [s, v] of [['0', 0], ['1000', 1000], ['0.5', 0.5], ['007', 7], ['999.999', 999.999], ['1000.000', 1000]]) ok(`前进 ${s}`, [o('forward', v, 1)]);
  ok('右转 360\n左转 0\n右转 0.25', [o('right', 360, 1), o('left', 0, 2), o('right', 0.25, 3)]);
  for (const v of ['-1', '+1', '.5', '5.', '1e2', '0x10', 'Infinity', 'NaN', '1,5', '1..2']) bad(`前进 ${v}`, 1, '不是有效的数字');
  bad('前进 1000.01', 1, '0 到 1000'); bad('前进 1001', 1, '0 到 1000');
  bad('右转 360.5', 1, '0 到 360'); bad('左转 361', 1, '0 到 360');
  bad('重复 0\n结束', 1, '1 到 1000'); bad('重复 1001\n结束', 1, '1 到 1000');
  bad('重复 1.5\n结束', 1, '整数'); bad('重复 -2\n结束', 1, '不是有效的数字');
  ok('重复 2.0\n前进 1\n结束', [o('forward', 1, 2), o('forward', 1, 2)]);
});

group('unicode', () => {
  ok('前进\u300010', [o('forward', 10, 1)]);
  ok('\ufeff\u3000前进 3\u00a0', [o('forward', 3, 1)]);
  ok('# 🐉 注释 ✨\n前进 1', [o('forward', 1, 2)]);
  bad('前进 １０', 1, '「１０」'); bad('前进 ٣', 1, '不是有效的数字');
  bad('🐢 1', 1, '「🐢」'); bad('前进\u200b10', 1, '不认识的指令');
  bad('前进 1\u2028右转 2', 1, '多余内容');
});

group('color case', () => {
  ok('颜色 #ABCDEF\n颜色 #AbC\n颜色 #0f0', [o('color', '#abcdef', 1), o('color', '#abc', 2), o('color', '#0f0', 3)]);
  for (const s of ['颜色', '颜色 abc', '颜色 #abcd', '颜色 #ggg', '颜色 #12345', '颜色 #1234567', '颜色 ＃fff', '颜色 red']) bad(s, 1, '#rrggbb');
});

group('operation count and order', () => {
  ok('重复 3\n前进 1\n右转 2\n结束', Array(3).fill([o('forward', 1, 2), o('right', 2, 3)]).flat());
  const got = len('重复 2\n颜色 #FFF\n重复 3\n左转 5\n结束\n结束', 8);
  assert.equal(got.map(x => x.line).join(), '2,4,4,4,2,4,4,4'); assert.equal(got[0].value, '#fff'); checks += 2;
});

group('four nesting levels', () => {
  const got = len(nest(4, '前进 1'), 16);
  assert.ok(got.every(x => x.line === 5)); checks++;
  bad(nest(5, '前进 1'), 5, '嵌套 4 层');
  const sib = len(nest(3, ['重复 2', '前进 1', '结束', '重复 2', '右转 1', '结束']), 32);
  assert.equal(sib.map(x => x.line).join(), Array(8).fill('5,5,8,8').join()); checks++;
});

group('loop limit boundary', () => {
  len('重复 1000\n前进 1\n结束', 1000); len('前进 1\n重复 999\n前进 1\n结束', 1000);
  len(nest(3, '前进 1', 10), 1000); len('抬笔\n'.repeat(1000), 1000);
  bad('重复 1000\n前进 1\n右转 1\n结束', 1, '超过 1000 步'); bad('前进 1\n重复 1000\n前进 1\n结束', 2, '超过 1000 步');
  bad('重复 10\n重复 10\n重复 11\n前进 1\n结束\n结束\n结束', 1, '超过 1000 步');
  bad('抬笔\n'.repeat(1001), 1001, '超过 1000 步'); bad(nest(2, '前进 1', 1000), 1, '超过 1000 步');
});

group('extreme empty loops', () => {
  ok(nest(4, [], 1000), []); ok(nest(4, '# 空', 1000), []);
  ok(Array(50).fill('重复 1000\n结束').join('\n'), []);
  ok('前进 1\n' + nest(4, '// 只有注释', 1000) + '\n前进 2', [o('forward', 1, 1), o('forward', 2, 11)]);
  const got = len('重复 1000\n重复 1000\n结束\n抬笔\n结束', 1000);
  assert.ok(got.every(x => x.line === 4 && x.op === 'penup')); checks++;
});

group('input guards', () => {
  len('前进 1\n'.repeat(800), 800);
  bad('前进 1\n'.repeat(800) + 'x', 801, '4001'); bad('#'.repeat(4001), 1, '超过上限 4000');
  bad('前进 1\r\n'.repeat(700), 667, '程序共 4200 个字符');
  for (const v of [42, null, undefined, ['前进 1']]) {
    let e = null; try { run(v); } catch (x) { e = x; }
    assert.equal(e?.message, '程序内容必须是文本'); assert.equal(e.line, undefined); checks++;
  }
});

group('property sweep', () => {
  let seed = 0x2545f491;
  const rnd = n => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; };
  const seps = ['\n', '\r\n', '\r'], hex = '0123456789abcdefABCDEF';
  for (let t = 0; t < 300; t++) {
    const wrap = rnd(2) === 1, lines = wrap ? ['重复 1'] : [], exp = [], n = 1 + rnd(25);
    for (let i = 0; i < n; i++) {
      const k = rnd(7), ln = lines.length + 1, pad = ' '.repeat(rnd(3));
      if (k === 0) { const v = `${rnd(1000)}.${rnd(100)}`; lines.push(`${pad}前进 ${v}`); exp.push(o('forward', Number(v), ln)); }
      else if (k < 3) { const v = rnd(360); lines.push(`${pad}${k === 1 ? '右转' : '左转'} ${v}`); exp.push(o(k === 1 ? 'right' : 'left', v, ln)); }
      else if (k === 3) { const h = '#' + Array.from({ length: 6 }, () => hex[rnd(22)]).join(''); lines.push(`${pad}颜色 ${h}`); exp.push(o('color', h.toLowerCase(), ln)); }
      else if (k === 4) { const up = rnd(2) === 1; lines.push(pad + (up ? '抬笔' : '落笔')); exp.push(o(up ? 'penup' : 'pendown', null, ln)); }
      else lines.push(rnd(2) ? '' : `${pad}# 注释 ${i}`);
    }
    let want = exp;
    if (wrap) { const c = 1 + rnd(Math.floor(1000 / Math.max(exp.length, 1))); lines[0] = `重复 ${c}`; lines.push('结束'); want = Array(c).fill(exp).flat(); }
    // A blank line between CR and LF must not accidentally fuse into a single
    // CRLF. Keep one harmless space there so expected line numbers stay valid.
    ok(lines.map((l, i) => (i ? seps[rnd(3)] : '') + (l || ' ')).join(''), want);
  }
});

group('samples', () => {
  const a = src.indexOf('const SAMPLES='), b = src.indexOf('const HELP=');
  assert.ok(a > 0 && b > a, '找不到 SAMPLES 声明');
  const decl = src.slice(a, b).trim();
  assert.ok(decl.endsWith('];'));
  const samples = J(vm.runInContext(decl + '\nSAMPLES;', vm.createContext({}), { timeout: MS }));
  const LABEL = { forward: '前进', right: '右转', left: '左转', color: '颜色', penup: '抬笔', pendown: '落笔' };
  assert.deepEqual(samples.map(s => s.name), ['玉莲方阵', '琥珀星环', '星轨织锦']);
  samples.forEach((s, idx) => {
    const ops = len(s.code, [121, 201, 321][idx]), rows = s.code.split('\n');
    ok(s.code.replace(/\n/g, '\r\n'), ops);
    for (const op of ops) {
      const [cmd, arg] = rows[op.line - 1].trim().split(/\s+/);
      assert.equal(cmd, LABEL[op.op], `${s.name} 第 ${op.line} 行`);
      if (op.op === 'color') assert.equal(op.value, arg.toLowerCase());
      else if (op.value !== null) assert.equal(op.value, Number(arg));
    }
    let x = 180, y = 180, h = 0; // centre of 360 square, heading up, right turn = clockwise
    for (const op of ops) {
      if (op.op === 'right') h += op.value;
      else if (op.op === 'left') h -= op.value;
      else if (op.op === 'forward') {
        const r = h * Math.PI / 180; x += Math.sin(r) * op.value; y -= Math.cos(r) * op.value;
        assert.ok(x >= -1e-6 && x <= 360 + 1e-6 && y >= -1e-6 && y <= 360 + 1e-6, `${s.name} 越界 (${x}, ${y})`);
      }
    }
    checks += 3;
  });
});

// ---- 纠错建议（suggest & fix）----
vm.runInContext('globalThis.__applyFix=plotter.applyFix;', ctx, { timeout: MS });
function err(text) {
  try { run(text); } catch (x) { return x; }
  assert.fail(`应当报错：${JSON.stringify(text).slice(0, 80)}`);
}
function patch(text, f) {
  ctx.__t = text; ctx.__f = f;
  try { return vm.runInContext('__applyFix(__t,__f)', ctx, { timeout: MS }); } finally { delete ctx.__t; delete ctx.__f; }
}
function fix(text, line, want, part) {
  const e = err(text);
  assert.equal(e.line, line, e.message);
  assert.match(e.message, new RegExp(`^第 ${line} 行：`));
  if (part) assert.ok(e.message.includes(part), `「${part}」不在：${e.message}`);
  assert.ok(e.fix, `缺少建议：${e.message}`);
  assert.equal(e.fix.line, line); assert.equal(e.fix.text, want, e.message);
  assert.ok(e.message.endsWith(`是不是想写「${want.trim()}」？`), e.message);
  const out = patch(text, J(e.fix));
  assert.equal(typeof out, 'string');
  checks += 2;
  return out;
}
function nofix(text, line) {
  const e = err(text);
  assert.equal(e.line, line, e.message);
  assert.equal(e.fix, undefined, `不应给建议：${e.message}`);
  assert.ok(!e.message.includes('是不是想写'), e.message);
  checks++;
}

group('suggest: aliases and variants', () => {
  for (const [s, w] of [['forward 10', '前进 10'], ['FORWARD 1', '前进 1'], ['fd 30', '前进 30'], ['Fd 0.5', '前进 0.5'],
    ['RT 90', '右转 90'], ['right 45', '右转 45'], ['lt 45', '左转 45'], ['Left 360', '左转 360'],
    ['penup', '抬笔'], ['PU', '抬笔'], ['pendown', '落笔'], ['PD', '落笔'],
    ['color #FFF', '颜色 #FFF'], ['colour #5fb59a', '颜色 #5fb59a'],
    ['前進 10', '前进 10'], ['右轉 90', '右转 90'], ['左轉 1', '左转 1'], ['顏色 #abc', '颜色 #abc'],
    ['擡筆', '抬笔'], ['抬筆', '抬笔'], ['落筆', '落笔']]) {
    const out = fix(s, 1, w, '不认识的指令');
    ok(out, run(w));
  }
  ok(fix('repeat 3\n前进 1\n结束', 1, '重复 3'), Array(3).fill(o('forward', 1, 2)));
  ok(fix('重複 2\n前进 1\n结束', 1, '重复 2'), Array(2).fill(o('forward', 1, 2)));
  ok(fix('重复 2\n前进 1\nend', 3, '结束'), Array(2).fill(o('forward', 1, 2)));
  ok(fix('重复 2\n前进 1\n結束', 3, '结束'), Array(2).fill(o('forward', 1, 2)));
});

group('suggest: missing space, invisible chars, full-width', () => {
  for (const [s, w] of [['前进10', '前进 10'], ['右转90.5', '右转 90.5'], ['forward10', '前进 10'], ['fd7', '前进 7'],
    ['前进​10', '前进 10'], ['前进​ 10', '前进 10'], ['颜色#fff', '颜色 #fff'], ['color#ABCDEF', '颜色 #ABCDEF'],
    ['前进１０', '前进 10']]) fix(s, 1, w, '不认识的指令');
  ok(fix('重复4\n前进 1\n结束', 1, '重复 4'), Array(4).fill(o('forward', 1, 2)));
  fix('前进 １０', 1, '前进 10', '「１０」'); fix('右转 ９０．５', 1, '右转 90.5', '不是有效的数字');
  fix('左转 ４５。５', 1, '左转 45.5'); ok(fix('重复 ３\n前进 1\n结束', 1, '重复 3', '不是有效的数字'), Array(3).fill(o('forward', 1, 2)));
  fix('颜色 ＃fff', 1, '颜色 #fff', '#rrggbb'); fix('颜色 ＃ＡＢＣ', 1, '颜色 #ABC', '#rrggbb');
  fix('颜色 abc', 1, '颜色 #abc', '#rrggbb'); fix('颜色 5fb59a', 1, '颜色 #5fb59a', '#rrggbb');
});

// 行内注释：只给文字说明（注释必须单独占一行），绝不提供会删掉注释的一键修正。
function inline(text, line, part) {
  nofix(text, line);
  const e = err(text);
  assert.ok(e.message.includes(part), `「${part}」不在：${e.message}`);
  assert.ok(e.message.includes('注释必须单独占一行'), e.message);
  checks++;
}

group('suggest: inline comments, indentation, CRLF', () => {
  inline('前进 35 // 这是我的注释', 1, '「前进 35 // 这是我的注释」包含多余内容');
  inline('  前进 35 // 这是我的注释', 1, '多余内容'); inline('前进 1 # 注释', 1, '多余内容');
  inline('右转 9 // 说明 文字', 1, '多余内容'); inline('颜色 #fff # 金色', 1, '多余内容');
  inline('抬笔 # 移动', 1, '多余内容'); inline('抬笔 #移动', 1, '不需要参数'); inline('落笔 //x', 1, '不需要参数');
  inline('重复 2\n前进 1\n结束 //尾', 3, '不需要参数'); inline('重复 2\n前进 1\n结束 # 循环尾', 3, '多余内容');
  // 先修正其他行的误写时，行内注释原样保留；用户自行把注释移到单独一行后可通过。
  const kept = fix('fd 1\n前进 2 # 我的注释', 1, '前进 1');
  assert.equal(kept, '前进 1\n前进 2 # 我的注释'); checks++;
  inline(kept, 2, '多余内容');
  ok('// 这是我的注释\n前进 35', [o('forward', 35, 2)]);
  const out = fix('重复 2\n    forward 5\n结束', 2, '    前进 5');
  assert.equal(out, '重复 2\n    前进 5\n结束'); checks++;
  ok(out, [o('forward', 5, 2), o('forward', 5, 2)]);
  assert.equal(fix('前进 1\r\n前进10\r\n右转 1', 2, '前进 10'), '前进 1\r\n前进 10\r\n右转 1');
  assert.equal(fix('前进 1\r右转90\n左转 2', 2, '右转 90'), '前进 1\r右转 90\n左转 2');
  assert.equal(fix('\t前进 1\n\tfd 2', 2, '\t前进 2'), '\t前进 1\n\t前进 2'); checks += 3;
});

group('suggest: no unsafe guesses', () => {
  for (const s of ['飞 3', '🐢 1', '前进 x', '前进 -1', '前进 1001', '前进 1e2', '前进 Infinity', '右转 361',
    '颜色 red', '颜色 #abcd', '颜色', '颜色 #fff #000', '前进 1 2', 'end 5', 'forward', 'fd 2000', 'repeat 0',
    'forward10x', '前进x', 'pd 1', '抬笔 1', '结束 1', 'goto 10', '前', '重复']) nofix(s, 1);
  // 建议只按单行验证：修正第 2 行后，第 5 行的嵌套超限照常报错且不给建议。
  const deep = fix('重复 2\nrepeat 3\n重复 1\n重复 1\n重复 1\n前进 1\n结束\n结束\n结束\n结束\n结束', 2, '重复 3');
  nofix(deep, 5); bad(deep, 5, '嵌套 4 层');
  nofix('重复 2\n前进 1', 1); nofix('前进 1\n结束', 2); nofix('#'.repeat(4001), 1);
  nofix('重复 1000\n前进 1\n右转 1\n结束', 1);
  ok('前进 1', [o('forward', 1, 1)]); // 探测解析不得污染后续编译
  ok('  前进 2\n右转 3', [o('forward', 2, 1), o('right', 3, 2)]);
});

group('applyFix guards', () => {
  const near = '#'.repeat(3994) + '\n前进10';
  assert.equal(near.length, 3999);
  assert.equal(fix(near, 2, '前进 10').length, 4000);
  const full = '#'.repeat(3995) + '\n前进10', e = err(full);
  assert.equal(full.length, 4000); assert.equal(e.fix.line, 2);
  assert.equal(patch(full, J(e.fix)), null, '超过 4000 字符时不得给出修改结果');
  for (const f of [null, undefined, {}, { line: 0, text: 'x' }, { line: 3, text: 'x' }, { line: 1.5, text: 'x' }, { line: NaN, text: 'x' }, { line: 1 }])
    assert.equal(patch('前进 1\n右转 2', f), null, JSON.stringify(f));
  assert.equal(patch(42, { line: 1, text: 'x' }), null);
  assert.equal(patch('a\nb', { line: 2, text: 'c' }), 'a\nc');
  checks += 16;
});

// 行内注释没有一键修正：扫描遇到它时确认注释仍在原行，再模拟用户手动把注释移到上一行。
group('suggest sweep: repeated fixes converge to canonical program', () => {
  let seed = 0x1badf00d;
  const rnd = n => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; };
  const wide = s => s.replace(/[0-9.#a-fA-F]/g, c => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
  const hex = '0123456789abcdef';
  for (let t = 0; t < 200; t++) {
    const good = [], typo = [], n = 1 + rnd(12);
    for (let i = 0; i < n; i++) {
      const pad = ' '.repeat(rnd(3)), k = rnd(5);
      let g, vars;
      if (k === 0) { const v = `${rnd(1000)}`; g = `前进 ${v}`; vars = [`forward ${v}`, `fd ${v}`, `前进${v}`, `前進 ${v}`, `前进 ${wide(v)}`, `FD${v}`]; }
      else if (k === 1) { const v = `${rnd(360)}`; g = `右转 ${v}`; vars = [`rt ${v}`, `right ${v}`, `右转${v}`, `右轉 ${v}`, `右转 ${wide(v)}`]; }
      else if (k === 2) { const v = `${rnd(360)}`; g = `左转 ${v}`; vars = [`lt ${v}`, `LEFT ${v}`, `左转${v}`, `左轉 ${v}`]; }
      else if (k === 3) { const h = Array.from({ length: 6 }, () => hex[rnd(16)]).join(''); g = `颜色 #${h}`; vars = [`color #${h}`, `颜色 ${h}`, `颜色 ${wide('#' + h)}`, `顏色 #${h}`, `颜色#${h}`]; }
      else { const up = rnd(2); g = up ? '抬笔' : '落笔'; vars = up ? ['penup', 'PU', '擡筆'] : ['pendown', 'pd', '落筆']; }
      const r = rnd(3);
      if (r === 2) good.push(`${pad}# 注释${i}`);
      good.push(pad + g);
      typo.push(pad + (r === 0 ? g : r === 1 ? vars[rnd(vars.length)] : `${g} # 注释${i}`));
    }
    let text = typo.join('\n'), rounds = 0;
    for (;;) {
      let e = null; try { run(text); } catch (x) { e = x; }
      if (!e) break;
      const rows = text.split('\n'), row = rows[e.line - 1], m = row.match(/^( *)(.*?) (# 注释\d+)$/);
      if (m) {
        assert.equal(e.fix, undefined, `第 ${t} 例行内注释不应给建议：${e.message}`);
        assert.ok(e.message.includes('注释必须单独占一行') && e.message.includes(m[3]), e.message);
        rows.splice(e.line - 1, 1, m[1] + m[3], m[1] + m[2]); text = rows.join('\n');
      } else {
        assert.ok(e.fix, `第 ${t} 例无建议：${e.message}`);
        text = patch(text, J(e.fix));
      }
      rounds++;
      assert.ok(rounds <= n, '修正轮数超过行数');
    }
    assert.equal(text, good.join('\n'), `第 ${t} 例修正结果不同`);
    ok(text, run(good.join('\n')));
  }
});

// ---- 批次 1：错误行定位 ----
vm.runInContext('globalThis.__lineSpan=plotter.lineSpan;', ctx, { timeout: MS });
function span(text, line) {
  ctx.__t = text; ctx.__l = line;
  try { return J(vm.runInContext('__lineSpan(__t,__l)', ctx, { timeout: MS })); } finally { delete ctx.__t; delete ctx.__l; }
}

group('lineSpan: offsets per line, all separators', () => {
  const t = 'ab\r\ncd\ref\n\ngh';
  for (const [line, s, e] of [[1, 0, 2], [2, 4, 6], [3, 7, 9], [4, 10, 10], [5, 11, 13]]) { assert.deepEqual(span(t, line), { start: s, end: e }, `第 ${line} 行`); checks++; }
  assert.deepEqual(span('', 1), { start: 0, end: 0 }); assert.deepEqual(span('a\n', 2), { start: 2, end: 2 });
  for (const [x, l] of [[t, 6], [t, 0], [t, -1], [t, 1.5], [t, NaN], [t, '1'], [42, 1], [null, 1], ['a', undefined]]) assert.equal(span(x, l), null, JSON.stringify([x, l]));
  checks += 11;
  let seed = 0x5eed1234;
  const rnd = n => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; };
  const seps = ['\n', '\r\n', '\r'], chars = ['前', '进', ' ', '1', '#', '\t', '🐉'];
  for (let k = 0; k < 200; k++) {
    const rows = Array.from({ length: 1 + rnd(8) }, () => Array.from({ length: rnd(6) }, () => chars[rnd(7)]).join(''));
    const text = rows.map((r, i) => (i ? seps[rnd(3)] : '') + r).join(''), split = text.split(/\r\n|\r|\n/);
    split.forEach((r, i) => { const sp = span(text, i + 1); assert.equal(text.slice(sp.start, sp.end), r, JSON.stringify(text)); });
    assert.equal(span(text, split.length + 1), null);
    checks++;
  }
});

// 模拟 DOM：只实现 open() 用到的最小接口，在独立上下文中运行，不触及真实浏览器、文件或网络。
const DOM_SRC = `(() => {
    const st = { focused: null, frames: [], confirms: [], answer: true, files: 0 };
    class El {
      constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.parent = null; this.attrs = {}; this.style = {};
        this.ls = {}; this.hidden = false; this.textContent = ''; this.value = ''; this.scrollTop = 0; this.clientHeight = 300;
        this.clientWidth = 360; this.width = 0; this.height = 0; this.sel = null; this.cls = new Set();
        const c = this.cls; this.classList = { toggle: (n, on) => { if (on === undefined ? !c.has(n) : on) c.add(n); else c.delete(n); }, contains: n => c.has(n), add: n => c.add(n) }; }
      set className(v) { this.cls.clear(); String(v).split(/\\s+/).filter(Boolean).forEach(n => this.cls.add(n)); }
      get className() { return [...this.cls].join(' '); }
      setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
      addEventListener(t, f, o) { (this.ls[t] = this.ls[t] || []).push({ f, cap: o === true || !!(o && o.capture), once: !!(o && o.once) }); }
      removeEventListener(t, f) { this.ls[t] = (this.ls[t] || []).filter(g => g.f !== f); }
      fire(e, phase) { (this.ls[e.type] || []).slice().forEach(g => { if (phase === 'cap' ? !g.cap : phase === 'bub' ? g.cap : false) return;
        if (g.once) this.removeEventListener(e.type, g.f); g.f(e); }); }
      dispatchEvent(e) { if (!e.target) e.target = this; this.fire(e); return true; }
      // 点击按真实顺序：祖先捕获 → 目标 → 祖先冒泡。
      click() { if (this.disabled) return; const e = { type: 'click', target: this }, up = [];
        for (let n = this.parent; n; n = n.parent) up.push(n);
        up.slice().reverse().forEach(n => n.fire(e, 'cap')); this.fire(e); up.forEach(n => n.fire(e, 'bub')); }
      is(s) { return s.startsWith('.') ? this.cls.has(s.slice(1)) : this.tagName === s.toUpperCase(); }
      closest(sel) {
        for (let n = this; n; n = n.parent) for (const alt of sel.split(',')) {
          const parts = alt.trim().split(/\\s+/); if (!n.is(parts.pop())) continue;
          let a = n.parent, ok = true;
          while (parts.length) { const p = parts.pop(); while (a && !a.is(p)) a = a.parent; if (!a) { ok = false; break; } a = a.parent; }
          if (ok) return n;
        }
        return null;
      }
      focus() { st.focused = this; }
      setSelectionRange(a, b) { this.sel = [a, b]; }
      get isConnected() { let n = this; while (n.parent) n = n.parent; return n === desk; }
      all() { return this.children.flatMap(c => [c, ...c.all()]); }
      querySelectorAll(s) { return this.all().filter(e => e.tagName === s.toUpperCase()); }
      getContext() { return new Proxy({}, { get: () => () => {}, set: () => true }); }
    }
    const desk = new El('dialog'); desk.open = true; desk.contains = e => desk.all().includes(e);
    globalThis.desk = desk;
    globalThis.sheet = () => { desk.children.forEach(c => { c.parent = null; }); desk.children = []; };
    globalThis.element = (tag, text, parent, on) => { const e = new El(tag); e.textContent = text; e.parent = parent; parent.children.push(e); if (on) e.addEventListener('click', on); return e; };
    globalThis.plotterFiles = () => { st.files++; };
    globalThis.window = { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} };
    globalThis.getComputedStyle = () => ({ lineHeight: '20px', paddingTop: '10px' });
    globalThis.requestAnimationFrame = f => st.frames.push(f);
    globalThis.cancelAnimationFrame = () => { st.frames.length = 0; };
    globalThis.confirm = m => { st.confirms.push(m); return typeof st.answer === 'function' ? st.answer(m) : st.answer; };
    globalThis.Event = class { constructor(type, o) { this.type = type; this.bubbles = !!(o && o.bubbles); } };
    st.created = []; st.blobs = []; st.revoked = []; st.timers = [];
    globalThis.document = { createElement: t => { const e = new El(t); st.created.push(e); return e; } };
    globalThis.Blob = class { constructor(parts, o) { this.parts = parts; this.type = o && o.type; } };
    globalThis.URL = { createObjectURL: b => { st.blobs.push(b); return 'blob:' + st.blobs.length; }, revokeObjectURL: u => st.revoked.push(u) };
    globalThis.setTimeout = f => st.timers.push(f);
    globalThis.__st = st;
  })();`;
// 每次返回一个全新的隔离上下文；同一上下文内多次 open() 共享内存草稿，与真实页面一致。
function newUi(realFiles) {
  const c = vm.createContext(realFiles ? { TextDecoder } : {});
  vm.runInContext(DOM_SRC, c, { timeout: MS });
  if (realFiles) vm.runInContext(filesSrc, c, { timeout: MS, filename: 'plotter-files.js' });
  vm.runInContext(src, c, { timeout: MS, filename: 'plotter.js' });
  const u = {
    c, st: c.__st,
    open() { vm.runInContext('plotter.open()', c, { timeout: MS }); return u; },
    els() { return c.desk.all(); },
    cls(n) { return u.els().find(e => e.cls.has(n)); },
    btn(t) { return u.els().find(e => e.tagName === 'BUTTON' && e.textContent === t); },
    get ta() { return u.els().find(e => e.tagName === 'TEXTAREA'); },
    get status() { return u.cls('plotter-status').textContent; },
    get jump() { return u.cls('plotter-jump'); },
    get fix() { return u.cls('plotter-fix'); },
    get mark() { return u.cls('plotter-mark'); },
    type(text) { u.ta.value = text; u.ta.dispatchEvent({ type: 'input' }); },
    frames() { for (let k = 0; k < 2000 && u.st.frames.length; k++) u.st.frames.shift()(); },
  };
  return u;
}
const show = v => typeof v === 'string' ? JSON.stringify(v) : String(v && v.tagName || v);
const eq = (a, b, m) => { if (a !== b) assert.fail(m ? `${m}：${show(a)} ≠ ${show(b)}` : `${show(a)} ≠ ${show(b)}`); checks++; };
const yes = (v, m) => { assert.ok(v, m ?? '条件不成立'); checks++; };

group('ui: jump-to-error button', () => {
  const u = newUi().open();
  eq(u.st.files, 1, 'plotterFiles 只挂载一次');
  eq(u.status, '已编译 121 步 · 点击「单步」或「运行」');
  eq(u.jump.hidden, true); eq(u.jump.textContent, ''); eq(u.mark.cls.has('is-on'), false);
  eq(u.els().filter(e => e.tagName === 'BUTTON').every(b => b.type === 'button'), true, '所有按钮均为 type=button');
  // 第 1 行有可修正的误写：定位与建议按钮同时出现，定位不改动文字。
  u.type('fd 1\n前进 2\n飞 3');
  yes(u.status.startsWith('第 1 行：'), u.status);
  eq(u.jump.hidden, false); eq(u.jump.textContent, '定位到第 1 行'); eq(u.fix.hidden, false);
  u.st.focused = null; u.jump.click();
  eq(u.st.focused, u.ta); assert.deepEqual([...u.ta.sel], [4, 4]); checks++;
  eq(u.ta.value, 'fd 1\n前进 2\n飞 3', '定位不得修改文字');
  yes(u.mark.cls.has('is-on') && u.mark.cls.has('is-error')); eq(u.mark.style.top, '10px');
  // 套用建议后，错误转到第 3 行（无建议），定位按钮随之更新。
  u.fix.click();
  eq(u.ta.value, '前进 1\n前进 2\n飞 3'); eq(u.fix.hidden, true);
  eq(u.jump.textContent, '定位到第 3 行'); eq(u.st.focused, u.ta, '无后续建议时焦点留在编辑框');
  u.jump.click();
  assert.deepEqual([...u.ta.sel], [13, 13]); checks++;
  eq(u.mark.style.top, '50px');
  // 屏幕外的出错行：滚动到可见位置，标记跟随。
  u.type('前进 1\n'.repeat(39) + '  飞 3');
  eq(u.jump.textContent, '定位到第 40 行'); u.ta.scrollTop = 0; u.jump.click();
  eq(u.ta.scrollTop, 720); eq(u.mark.style.top, '70px'); assert.deepEqual([...u.ta.sel], [39 * 5 + 5, 39 * 5 + 5]); checks++;
  // CRLF 与 CR 换行时也定位到正确偏移。
  u.type('前进 1\r\n前进 2\r飞 3');
  u.jump.click(); assert.deepEqual([...u.ta.sel], [14, 14]); checks++;
  // 修好后按钮隐藏；隐藏状态下误触也不移动光标。
  u.type('前进 1\n前进 2');
  eq(u.jump.hidden, true); eq(u.jump.textContent, '');
  u.st.focused = null; u.ta.sel = null; u.jump.click();
  eq(u.st.focused, null); eq(u.ta.sel, null);
  // 嵌套超限、缺少结束、超过步数：定位到报告的那一行。
  for (const [t, l] of [['重复 2\n前进 1', 1], ['前进 1\n结束', 2], ['前进 1\n重复 1000\n前进 1\n结束', 2], ['重复 1\n重复 1\n重复 1\n重复 1\n重复 1\n结束\n结束\n结束\n结束\n结束', 5]]) {
    u.type(t); eq(u.jump.textContent, `定位到第 ${l} 行`); u.jump.click();
    const s = span(t, l); assert.deepEqual([...u.ta.sel], [s.end, s.end]); checks++;
  }
});

group('ui: drafts, restore and run unchanged', () => {
  const u = newUi().open();
  u.type('前进 1\n飞');
  u.btn('琥珀星环').click();
  eq(u.status, '已编译 201 步 · 点击「单步」或「运行」'); eq(u.jump.hidden, true, '切换到无错示例后定位按钮隐藏');
  u.btn('玉莲方阵').click();
  eq(u.ta.value, '前进 1\n飞', '切换标签不丢草稿'); eq(u.jump.textContent, '定位到第 2 行');
  eq(u.st.confirms.length, 0, '切换标签不弹确认框');
  u.open();
  eq(u.ta.value, '前进 1\n飞', '重新打开保留内存草稿'); eq(u.jump.hidden, false);
  u.st.answer = false; u.btn('恢复示例').click();
  eq(u.st.confirms.length, 1); eq(u.ta.value, '前进 1\n飞', '取消恢复不改草稿');
  u.st.answer = true; u.btn('恢复示例').click();
  eq(u.status, '已恢复示例「玉莲方阵」 · 共 121 步'); eq(u.jump.hidden, true);
  u.btn('恢复示例').click(); eq(u.st.confirms.length, 2, '未修改时恢复不再确认');
  u.btn('单步').click(); yes(u.status.startsWith('第 1/121 步 · 第 2 行 · 颜色'), u.status);
  u.btn('运行').click(); eq(u.btn('暂停') !== undefined, true); u.frames();
  eq(u.status, '完成：共 121 步'); eq(u.btn('运行') !== undefined, true);
  u.type('飞'); u.btn('运行').click(); eq(u.st.frames.length, 0, '有错误时不运行');
  yes(u.status.startsWith('第 1 行：不认识的指令'), u.status);
});

// ---- 批次 2：TXT 导入的可恢复性（真实 plotter-files.js + 模拟 DOM + 内存文件）----
async function agroup(name, fn) { await fn(); groups++; console.log(`PASS ${name}`); }
const tick = () => new Promise(r => setImmediate(r));
const enc = s => new TextEncoder().encode(s);
// 内存中的模拟文件；hold=true 时读取挂起，直到调用 release()/fail()。
function mem(name, bytes, opt = {}) {
  const f = { name, size: opt.size ?? bytes.length, reads: 0 };
  let go, no;
  const p = opt.hold ? new Promise((a, b) => { go = a; no = b; }) : null;
  f.arrayBuffer = () => { f.reads++; if (opt.reject) return Promise.reject(new Error('io')); return p ? p.then(() => bytes.slice().buffer) : Promise.resolve(bytes.slice().buffer); };
  f.release = () => go(); f.fail = () => no(new Error('io'));
  return f;
}
function filesUi() {
  const u = newUi(true).open();
  const box = () => u.cls('plotter-files');
  Object.defineProperties(u, Object.getOwnPropertyDescriptors({ // 保留 getter，读取实时值
    get fstatus() { return box().children.find(e => e.tagName === 'P').textContent; },
    get input() { return box().children.find(e => e.tagName === 'INPUT'); },
    get draft() { return u.btn('作为草稿打开'); },
    get openBtn() { return u.btn('打开指令'); },
    async load(f, wait = true) { u.input.files = f ? [f] : []; u.input.dispatchEvent({ type: 'change' }); if (wait) { await tick(); await tick(); } },
  }));
  return u;
}

await agroup('files: decode, limits and clear messages', async () => {
  const u = filesUi();
  eq(u.input.accept, '.txt,text/plain'); eq(u.input.hidden, true); eq(u.draft.hidden, true);
  eq(u.els().filter(e => e.tagName === 'BUTTON').every(b => b.type === 'button'), true);
  const sample = u.ta.value;
  // BOM + CRLF：去掉 BOM，统一为 LF，替换前确认，替换后只编译不运行。
  await u.load(mem('a.TXT', enc('﻿前进 10\r\n右转 90\r\n')));
  eq(u.st.confirms.length, 1); eq(u.ta.value, '前进 10\n右转 90\n'); eq(u.fstatus, '已打开指令文件（12 字符）。');
  eq(u.status, '已编译 2 步 · 点击「单步」或「运行」'); eq(u.st.frames.length, 0, '打开文件不运行');
  eq(u.st.focused, u.ta); eq(u.openBtn.disabled, false);
  // 仅 CR 换行；制表符缩进允许。
  await u.load(mem('b.txt', enc('重复 2\r\t前进 1\r结束')));
  eq(u.ta.value, '重复 2\n\t前进 1\n结束'); eq(u.status, '已编译 2 步 · 点击「单步」或「运行」');
  // 内容相同不再确认；取消确认时草稿不变。
  const n = u.st.confirms.length;
  await u.load(mem('b.txt', enc('重复 2\n\t前进 1\n结束'))); eq(u.st.confirms.length, n, '内容相同不弹确认');
  u.st.answer = false; await u.load(mem('c.txt', enc('前进 5')));
  eq(u.fstatus, '已取消，草稿未改变。'); eq(u.ta.value, '重复 2\n\t前进 1\n结束'); u.st.answer = true;
  // 空编辑框直接打开，不弹确认。
  u.type(''); const m = u.st.confirms.length;
  await u.load(mem('d.txt', enc('前进 6'))); eq(u.st.confirms.length, m); eq(u.ta.value, '前进 6');
  const keep = u.ta.value;
  const refused = async (f, msg, reads) => {
    await u.load(f); eq(u.fstatus, msg); eq(u.ta.value, keep, msg); eq(u.draft.hidden, true); eq(u.openBtn.disabled, false);
    if (reads !== undefined) eq(f.reads, reads);
  };
  await refused(mem('x.md', enc('前进 1')), '只能打开 .txt 文本文件。', 0);
  await refused(mem('x.txt.png', enc('前进 1')), '只能打开 .txt 文本文件。', 0);
  // 字节边界：16004 由 size 直接拒绝（不读取）；size 谎报时以实际读取字节为准。
  await refused(mem('big.txt', new Uint8Array(16004).fill(35)), '文件过大（16004 字节），最多 16003 字节。', 0);
  await refused(mem('lie.txt', new Uint8Array(16004).fill(35), { size: 10 }), '文件过大（16004 字节），最多 16003 字节。', 1);
  // 16003 字节可读取，随后按字符上限拒绝并说明实际字符数，不截断。
  await refused(mem('edge.txt', new Uint8Array(16003).fill(35)), '指令过长（16003 个字符），最多 4000 个字符，请删减后再打开。', 1);
  // 字符边界：CRLF 统一后正好 4000 字符可以打开；4001 拒绝。
  const body = '# ' + 'x'.repeat(3990) + '\r\n前进 1\r\n'; // 统一换行后 2+3990+1+4+1 = 3998；BOM 不计
  eq(body.replace(/\r\n/g, '\n').length, 3998);
  await u.load(mem('ok.txt', enc('﻿' + body + '抬笔')));
  eq(u.ta.value.length, 4000); eq(u.status, '已编译 2 步 · 点击「单步」或「运行」');
  u.type(keep);
  await refused(mem('long.txt', enc(body + '抬笔 ')), '指令过长（4001 个字符），最多 4000 个字符，请删减后再打开。');
  // 编码：非法 UTF-8、GBK、UTF-16 LE/BE 都给出「另存为 UTF-8」的可操作提示。
  const u8 = '文件不是有效的 UTF-8 文本，请用记事本等编辑器「另存为」UTF-8 编码后再打开。';
  const u16 = '文件是 UTF-16 编码，请用记事本等编辑器「另存为」UTF-8 编码后再打开。';
  await refused(mem('bad.txt', Uint8Array.of(0xe5, 0x89, 0x8d, 0xc3, 0x28)), u8);
  await refused(mem('gbk.txt', Uint8Array.of(0xc7, 0xb0, 0xbd, 0xf8, 0x20, 0x31)), u8);
  await refused(mem('le.txt', Uint8Array.of(0xff, 0xfe, 0x4d, 0x52, 0x20, 0x00)), u16);
  await refused(mem('be.txt', Uint8Array.of(0xfe, 0xff, 0x52, 0x4d, 0x00, 0x20)), u16);
  await refused(mem('one.txt', Uint8Array.of(0xff)), u8);
  // 控制字符：指出所在行（任意换行方式），允许的制表符与换行不误报。
  for (const [t, l] of [['\f前进 1', 1], ['前进 1\n前进 2\x07', 2], ['前进 1\r\n\r\n\x00', 3], ['前进 1\r前进\x1b', 2], ['#\n#\n#\n\x7f', 4], ['前进 1\n\u0085', 2]])
    await refused(mem('ctl.txt', enc(t)), `文件第 ${l} 行含有不允许的控制字符，请删除后再打开。`);
  await refused(mem('blank.txt', enc(' \r\n\t\n')), '文件中没有指令。');
  await refused(mem('none.txt', new Uint8Array(0)), '文件中没有指令。');
  // 读取失败：报告并解除忙碌状态。
  await refused(mem('io.txt', enc('前进 1'), { reject: true }), '读取文件失败。', 1);
  // 取消选择：一切不变（包括上一次的提示）。
  await u.load(null); eq(u.fstatus, '读取文件失败。'); eq(u.ta.value, keep);
  eq(u.status, '已编译 1 步 · 点击「单步」或「运行」'); eq(u.st.frames.length, 0);
  // 草稿进入内存：切换标签再回来仍在；未改动的示例标签不受影响。
  u.btn('琥珀星环').click(); eq(u.ta.value !== keep, true); u.btn('玉莲方阵').click(); eq(u.ta.value, keep);
  yes(sample.startsWith('# 玉莲方阵'));
});

await agroup('files: draft offer, staleness and save', async () => {
  const u = filesUi();
  // 有错误的文件：不替换，提议作为草稿；打开后状态指向「定位到第 N 行」。
  await u.load(mem('e.txt', enc('前进 1\nfd 2\n飞 3')));
  eq(u.fstatus, '无法打开：第 2 行：不认识的指令「fd」。可用：前进、右转、左转、颜色、抬笔、落笔、重复、结束。是不是想写「前进 2」？ 可作为草稿修改，不会自动运行。');
  yes(u.ta.value.startsWith('# 玉莲方阵'), '提议阶段不改草稿'); eq(u.draft.hidden, false); eq(u.draft.disabled, false);
  u.draft.click();
  eq(u.ta.value, '前进 1\nfd 2\n飞 3'); eq(u.st.confirms.length, 1); eq(u.draft.hidden, true);
  eq(u.fstatus, '已作为草稿打开（13 字符），未运行。第 2 行需要修改，可点击「定位到第 2 行」。');
  eq(u.jump.hidden, false); eq(u.jump.textContent, '定位到第 2 行'); eq(u.fix.hidden, false); eq(u.st.frames.length, 0);
  u.draft.click(); eq(u.ta.value, '前进 1\nfd 2\n飞 3', '提议用过即失效');
  // 只有注释：提议草稿；打开后无错误，不附定位提示。编辑框为空时不确认。
  u.type(''); const c0 = u.st.confirms.length;
  await u.load(mem('n.txt', enc('# 只有注释\n// 第二行')));
  eq(u.fstatus, '文件中没有可运行的指令。 可作为草稿修改，不会自动运行。');
  u.draft.click(); eq(u.st.confirms.length, c0); eq(u.ta.value, '# 只有注释\n// 第二行');
  eq(u.fstatus, '已作为草稿打开（13 字符），未运行。'); eq(u.jump.hidden, true);
  // 提议在编辑、切换示例、恢复示例、关闭对话框后失效，并清除提示。
  const offerIt = async () => { u.type('前进 9'); await u.load(mem('e.txt', enc('飞'))); eq(u.draft.hidden, false); };
  await offerIt(); u.type('前进 8'); eq(u.draft.hidden, true); eq(u.fstatus, '');
  await offerIt(); u.btn('琥珀星环').click(); eq(u.draft.hidden, true); eq(u.fstatus, '');
  u.btn('玉莲方阵').click();
  await offerIt(); u.st.answer = false; u.btn('恢复示例').click(); u.st.answer = true; eq(u.draft.hidden, true);
  await offerIt(); u.btn('单步').click(); eq(u.draft.hidden, false, '与恢复无关的按钮不影响提议');
  // 编辑框被程序改动（无 input 事件）后点击：拒绝并说明。
  u.ta.value = '前进 7'; u.draft.click(); eq(u.fstatus, '草稿已变化，未替换。'); eq(u.ta.value, '前进 7'); eq(u.st.focused, u.openBtn);
  // 确认框打开期间草稿被改动：拒绝。确认框取消：草稿不变。
  u.type('前进 9'); await u.load(mem('e.txt', enc('飞')));
  u.st.answer = () => { u.ta.value = '前进 6'; return true; }; u.draft.click(); u.st.answer = true;
  eq(u.fstatus, '草稿已变化，未替换。'); eq(u.ta.value, '前进 6');
  u.type('前进 9'); await u.load(mem('e.txt', enc('飞')));
  u.st.answer = false; u.draft.click(); u.st.answer = true; eq(u.fstatus, '已取消，草稿未改变。'); eq(u.ta.value, '前进 9');
  // 正常文件的确认期间被改动：不替换。
  u.st.answer = () => { u.ta.value = '前进 5'; return true; };
  await u.load(mem('ok.txt', enc('前进 1'))); u.st.answer = true;
  eq(u.fstatus, '草稿已变化，未替换。'); eq(u.ta.value, '前进 5');
  // 读取期间：按钮禁用、再次选择被忽略；读取完成前编辑/切换标签/关闭 → 不替换、不提议。
  u.type('前进 4');
  for (const [act, err] of [[() => u.type('前进 3'), false], [() => u.btn('琥珀星环').click(), true], [() => u.type('前进 2'), true]]) {
    const before = u.ta.value, f = mem('slow.txt', enc(err ? '飞' : '前进 1'), { hold: true });
    await u.load(f); eq(u.fstatus, '正在读取……'); eq(u.openBtn.disabled, true);
    const g = mem('other.txt', enc('前进 1')); await u.load(g); eq(g.reads, 0, '读取期间忽略新选择');
    u.input.value = 'x'; u.openBtn.click(); eq(u.input.value, 'x', '忙碌时按钮无效');
    act(); const now = u.ta.value; yes(now !== before);
    f.release(); await tick(); await tick();
    eq(u.ta.value, now, '读取期间状态变化后不替换'); eq(u.draft.hidden, true); eq(u.openBtn.disabled, false);
    yes(err ? u.fstatus.startsWith('无法打开：第 1 行') : u.fstatus === '读取期间示例、对话框或草稿已变化，未替换。', u.fstatus);
    if (u.ta.value.startsWith('// 琥珀星环')) u.btn('玉莲方阵').click();
  }
  const slow = mem('slow.txt', enc('前进 1'), { hold: true });
  await u.load(slow); slow.fail(); await tick(); await tick();
  eq(u.fstatus, '读取文件失败。'); eq(u.openBtn.disabled, false);
  // 关闭对话框后到达的读取结果不写入。
  const late = mem('late.txt', enc('前进 1'), { hold: true }), was = u.ta.value;
  await u.load(late); u.c.desk.open = false; u.c.desk.dispatchEvent({ type: 'close' });
  late.release(); await tick(); await tick();
  eq(u.ta.value, was); eq(u.fstatus, '读取期间示例、对话框或草稿已变化，未替换。');
  u.c.desk.open = true;
  // 保存：原样保存（含错误），文件名随标签，链接稍后释放；不校验、不运行。
  u.btn('星轨织锦').click(); u.type('飞 1\r\n前进 2');
  u.btn('保存指令').click();
  const a = u.st.created.at(-1), b = u.st.blobs.at(-1);
  eq(a.download, '绘图指令-3.txt'); eq(b.parts[0], '飞 1\r\n前进 2'); eq(b.type, 'text/plain;charset=utf-8');
  eq(u.fstatus, '已请求浏览器保存文件，是否保存成功请以浏览器提示为准。');
  eq(u.st.revoked.length, 0); u.st.timers.forEach(f => f()); eq(u.st.revoked.at(-1), a.href);
  eq(u.st.frames.length, 0); eq(u.st.confirms.filter(m => !m.includes('替换')).length, 1, '只有恢复示例弹过一次确认');
});

// ---- 批次 3：学习体验（示例注释、常见错误速查、窄屏样式静态检查）----
// 批次 2 结束时的示例原文（含原有注释行），用于确认只新增了整行注释。
const ORIGINAL = [
  ['# 玉莲方阵：十二片方形花瓣', '颜色 #5fb59a', '重复 6', '  重复 4', '    前进 110', '    右转 90', '  结束', '  右转 30', '  颜色 #e8b04a', '  重复 4', '    前进 110', '    右转 90', '  结束', '  右转 30', '  颜色 #5fb59a', '结束'],
  ['// 琥珀星环：两层旋转的五角星', '颜色 #f0b45a', '重复 9', '  重复 5', '    前进 150', '    右转 144', '  结束', '  右转 40', '结束', '颜色 #f6ead2', '右转 20', '重复 9', '  重复 5', '    前进 70', '    右转 144', '  结束', '  右转 40', '结束'],
  ['# 星轨织锦：抬笔移动，绕圈点缀', '颜色 #e8b04a', '重复 8', '  抬笔', '  前进 120', '  落笔', '  重复 5', '    前进 28', '    右转 144', '  结束', '  抬笔', '  右转 180', '  前进 120', '  右转 225', '结束', '颜色 #5fb59a', '抬笔', '前进 103', '右转 95', '重复 4', '  重复 9', '    落笔', '    前进 9', '    抬笔', '    前进 9', '    右转 10', '  结束', '结束'],
];
const isNote = r => /^\s*(#|\/\/)/.test(r) && !/^\s*#(?:[0-9a-f]{3}|[0-9a-f]{6})\s*$/i.test(r);

group('samples: only whole-line comments added, steps unchanged', () => {
  const a = src.indexOf('const SAMPLES='), b = src.indexOf('const HELP=');
  const samples = J(vm.runInContext(src.slice(a, b).trim() + '\nSAMPLES;', vm.createContext({}), { timeout: MS }));
  samples.forEach((s, i) => {
    const rows = s.code.split('\n'), old = ORIGINAL[i];
    eq(rows[0], old[0], `${s.name} 第 1 行（标题注释）不变`);
    eq(rows.filter(r => !isNote(r)).join('\n'), old.filter(r => !isNote(r)).join('\n'), `${s.name} 指令行、缩进与顺序不变`);
    // 原有注释仍在，新增的行都是整行注释（不是行内注释，也不是空行）。
    eq(rows.filter(r => !old.includes(r)).every(isNote), true, `${s.name} 新增行均为整行注释`);
    yes(old.filter(isNote).every(r => rows.includes(r)), `${s.name} 原有注释保留`);
    yes(rows.filter(isNote).length - old.filter(isNote).length >= 2, `${s.name} 至少新增 2 行讲解`);
    eq(rows.every(r => r.trim() !== ''), true, `${s.name} 无空行`);
    // 注释风格与示例原有风格一致（玉莲/星轨用 #，琥珀用 //）。
    const mark = old[0].startsWith('//') ? '//' : '#';
    eq(rows.filter(isNote).every(r => r.trim().startsWith(mark)), true, `${s.name} 注释风格一致`);
    yes(s.code.length <= 4000);
    // 展开后的每一步（指令与数值）与旧示例逐项相同，只有行号随注释后移。
    const now = run(s.code), was = run(old.join('\n'));
    eq(now.length, was.length);
    eq(JSON.stringify(now.map(x => [x.op, x.value])), JSON.stringify(was.map(x => [x.op, x.value])), `${s.name} 步骤序列不变`);
  });
  // 单步：三个示例的第 1 步仍是第 2 行「颜色」，状态栏显示与以前相同。
  const u = newUi().open();
  for (const [name, steps, color] of [['玉莲方阵', 121, '#5fb59a'], ['琥珀星环', 201, '#f0b45a'], ['星轨织锦', 321, '#e8b04a']]) {
    u.btn(name).click(); eq(u.status, `已编译 ${steps} 步 · 点击「单步」或「运行」`);
    u.btn('单步').click(); eq(u.status, `第 1/${steps} 步 · 第 2 行 · 颜色 ${color}`);
    u.btn('复位').click();
  }
  eq(u.st.confirms.length, 0);
});

vm.runInContext('globalThis.__mistakes=plotter.mistakes;', ctx, { timeout: MS });
group('help: common mistakes are verified', () => {
  const list = J(vm.runInContext('__mistakes()', ctx, { timeout: MS }));
  eq(list.length, 5);
  // 每条错误写法都按速查所说的原因报错；正确写法能编译且至少有一步。
  const want = [[1, '不认识的指令', '前进 10'], [1, '「１０」', '前进 10'], [1, '注释必须单独占一行', null], [1, '缺少对应的「结束」', null], [1, '#rrggbb', null]];
  list.forEach((m, i) => {
    const e = err(m.bad), [line, part, fixTo] = want[i];
    eq(e.line, line, m.bad); yes(e.message.includes(part), e.message);
    // 有一键建议时，建议与速查给出的正确写法一致；没有时不得冒出建议。
    eq(e.fix ? e.fix.text : null, fixTo, `${m.bad} 的建议`);
    yes(run(m.good).length > 0, m.good);
    yes(m.tip.length > 0 && m.tip.length <= 24, m.tip);
  });
  len(list[3].good, 8); ok(list[2].good, [o('forward', 35, 2)]);
  // 返回副本：外部修改不影响速查内容。
  vm.runInContext('__mistakes()[0].bad="x"', ctx, { timeout: MS });
  eq(J(vm.runInContext('__mistakes()', ctx, { timeout: MS }))[0].bad, '前进10');
  // 界面：原有 7 条速查原样保留，其后是标题与 5 条「✗ … → ✓ …」。
  const u = newUi().open(), help = u.els().find(e => e.tagName === 'DETAILS');
  const [sum, ul, title, tips] = help.children;
  eq(sum.textContent, '指令速查'); eq(ul.children.length, 7);
  eq(ul.children[6].textContent, '写错时（如 forward 10、前进10、全角数字）会给出建议，点击建议按钮才会修改');
  eq(title.textContent, '常见错误 → 正确写法（⏎ 表示换行）'); eq(title.cls.has('plotter-help-title'), true);
  eq(tips.cls.has('plotter-mistakes'), true); eq(tips.children.length, 5);
  eq(tips.children[2].textContent, '✗ 前进 35 // 走一段 → ✓ // 走一段 ⏎ 前进 35：注释必须单独占一行');
  eq(tips.children[3].textContent, '✗ 重复 4 ⏎ 前进 50 ⏎ 右转 90 → ✓ 重复 4 ⏎ 前进 50 ⏎ 右转 90 ⏎ 结束：每个「重复」都要配一个「结束」');
  eq(u.status, '已编译 121 步 · 点击「单步」或「运行」', '速查不影响编辑框与编译');
});

// 只读取本项目的两份样式表文本做静态检查，不渲染、不写文件。
const css = await readFile(new URL('../arcade/plotter.css', import.meta.url), 'utf8');
const mcss = await readFile(new URL('../arcade/plotter-mobile.css', import.meta.url), 'utf8');
function media(text, query) {
  const at = text.indexOf(`@media ${query}{`);
  if (at < 0) return null;
  let depth = 0, i = text.indexOf('{', at);
  for (let j = i; j < text.length; j++) { if (text[j] === '{') depth++; else if (text[j] === '}' && --depth === 0) return text.slice(i + 1, j); }
  return null;
}
function rule(text, sel) {
  const m = text.match(new RegExp(`(?:^|[}\\s])${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
  return m ? m[1] : null;
}
group('css: narrow-screen and safety static checks', () => {
  for (const [name, t] of [['plotter.css', css], ['plotter-mobile.css', mcss]]) {
    const open = (t.match(/\{/g) || []).length, close = (t.match(/\}/g) || []).length;
    eq(open, close, `${name} 花括号配对`);
    eq(/url\(|@import|https?:/i.test(t.replace(/\/\*[\s\S]*?\*\//g, '')), false, `${name} 无外部资源`);
  }
  const narrow = media(mcss, '(max-width:640px)');
  yes(narrow, '窄屏媒体查询存在');
  yes(/min-height:44px/.test(rule(narrow, '#desk .plotter button')), '窄屏按钮 ≥44px');
  const jump = rule(narrow, '#desk .plotter .plotter-jump');
  yes(/align-self:stretch/.test(jump) && /min-height:44px/.test(jump), '定位按钮窄屏铺满且 44px');
  const area = rule(narrow, '#desk .plotter textarea');
  yes(/font-size:16px/.test(area), '编辑框 16px，避免 iOS 聚焦缩放');
  yes(/line-height:20px/.test(area) && /font:13px\/20px/.test(rule(css, '#desk .plotter textarea')), '行高 20px，与高亮条计算一致');
  const tip = rule(narrow, '#desk .plotter .plotter-mistakes li');
  yes(+tip.match(/font-size:(\d+)px/)[1] >= 13 && /overflow-wrap:anywhere/.test(tip), '常见错误窄屏 ≥13px 且可折行');
  // 隐藏状态必须真的不显示（按钮基础样式带 display 时 [hidden] 会失效）。
  for (const c of ['plotter-jump', 'plotter-fix']) eq(rule(css, `#desk .plotter .${c}[hidden]`), 'display:none', `.${c}[hidden]`);
  // plotter.js 里用到的每个 class 都有样式规则。
  const used = [...new Set([...src.matchAll(/className='([^']+)'/g)].flatMap(m => m[1].split(/\s+/)))];
  yes(used.length >= 12, used.join());
  for (const c of used) yes(new RegExp(`\\.${c}(?![\\w-])`).test(css + mcss), `.${c} 缺少样式`);
  // 窄屏下修正按钮可以折行（选择器比通用按钮规则更具体）。
  yes(/white-space:normal/.test(rule(css, '#desk .plotter .plotter-fix')));
});

// ---- 批次 4：跨批交互收尾 ----
// 草稿打开后的「第 N 行需要修改」提示（批次 2）必须与定位按钮（批次 1）同步：内容一变就清除，避免指向已修好的行。
await agroup('cross: stale line hint cleared, jump button stays truthful', async () => {
  const u = filesUi();
  const hinted = async () => {
    u.type('前进 9'); await u.load(mem('e.txt', enc('前进 1\nfd 2'))); u.draft.click();
    eq(u.fstatus, '已作为草稿打开（9 字符），未运行。第 2 行需要修改，可点击「定位到第 2 行」。');
    eq(u.jump.textContent, '定位到第 2 行');
  };
  // 一键建议修好后：行号提示清除，定位按钮隐藏，两者不再矛盾。
  await hinted(); u.fix.click();
  eq(u.ta.value, '前进 1\n前进 2'); eq(u.fstatus, ''); eq(u.jump.hidden, true); eq(u.st.frames.length, 0);
  // 手动编辑（即使仍有错误）也清除旧提示，定位按钮按新内容更新。
  await hinted(); u.type('飞\nfd 2'); eq(u.fstatus, ''); eq(u.jump.textContent, '定位到第 1 行');
  // 切换示例、恢复示例都会清除；回到草稿标签内容仍在，不弹框。
  await hinted(); u.btn('琥珀星环').click(); eq(u.fstatus, ''); u.btn('玉莲方阵').click(); eq(u.ta.value, '前进 1\nfd 2');
  await hinted(); u.st.answer = false; u.btn('恢复示例').click(); u.st.answer = true; eq(u.fstatus, ''); eq(u.ta.value, '前进 1\nfd 2');
  // 与内容无关的操作（定位、单步、复位）不清除提示。
  await hinted(); u.jump.click(); u.btn('单步').click(); u.btn('复位').click();
  yes(u.fstatus.includes('定位到第 2 行'), u.fstatus); eq(u.ta.value, '前进 1\nfd 2');
  // 关闭对话框清除提示。
  u.c.desk.dispatchEvent({ type: 'close' }); eq(u.fstatus, '');
  // 无错误的草稿（只有注释）不带提示，编辑后其他状态文字也不被误清。
  u.type(''); await u.load(mem('n.txt', enc('# 注释'))); u.draft.click();
  eq(u.fstatus, '已作为草稿打开（4 字符），未运行。'); u.type('前进 1'); eq(u.fstatus, '已作为草稿打开（4 字符），未运行。');
  // 正常打开的文件提示不因编辑清除（行为不变）。
  await u.load(mem('ok.txt', enc('前进 3'))); u.type('前进 4'); eq(u.fstatus, '已打开指令文件（4 字符）。');
});

// 三个示例 × 常见错误：在示例任意指令行引入速查里的错误，定位按钮都指向该行，套用建议（若有）后恢复原步数。
group('cross: sample edits, jump and fix round-trip', () => {
  const u = newUi().open();
  for (const [name, steps] of [['玉莲方阵', 121], ['琥珀星环', 201], ['星轨织锦', 321]]) {
    u.btn(name).click();
    const base = u.ta.value, rows = base.split('\n');
    rows.forEach((r, i) => {
      const m = r.match(/^(\s*)前进 (\d+)$/);
      if (!m) return;
      const broken = rows.slice(); broken[i] = `${m[1]}前进${m[2]}`;
      u.type(broken.join('\n'));
      eq(u.jump.textContent, `定位到第 ${i + 1} 行`, `${name} 第 ${i + 1} 行`);
      u.jump.click(); const s = span(u.ta.value, i + 1); eq(u.ta.sel[0], s.end);
      eq(u.fix.hidden, false); u.fix.click();
      eq(u.ta.value, base, `${name} 修正后与示例一致`); eq(u.status, `已按建议修改第 ${i + 1} 行 · 共 ${steps} 步，未运行`);
    });
    eq(u.jump.hidden, true);
  }
  eq(u.st.confirms.length, 0); eq(u.st.frames.length, 0);
});

console.log(`ALL PASS: ${groups} groups, ${checks} checks`);
