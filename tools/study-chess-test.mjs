// The study's game table: 象棋 / 五子棋 rules, AI, seated camera, shared table and the relay.
// Run: node --test tools/study-chess-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRelayServer } from '../server/relay.mjs';

const read = name => readFileSync(new URL('../arcade/' + name, import.meta.url), 'utf8');
function load(extra = {}, files = ['study-chess.js']) {
  const ctx = vm.createContext({ ...extra });
  for (const file of files) vm.runInContext(read(file), ctx, { filename: file });
  return ctx;
}
const chess = load().houseChess, R = chess.rules;
const plain = v => JSON.parse(JSON.stringify(v));

// ---------------------------------------------------------------- helpers
const xq = (r0, c0, r1, c1) => R.encode('xiangqi', { from: { r: r0, c: c0 }, to: { r: r1, c: c1 } });
const go = (r, c) => R.encode('gomoku', { r, c });
const KINGS = [[9, 3, 1], [0, 5, -1]];                        // on different files, so they never face each other
const targets = (g, r, c) => [...g.legal].map(m => R.decode('xiangqi', m)).filter(m => m.from.r === r && m.from.c === c)
  .map(m => `${m.to.r},${m.to.c}`).sort();

test('loads in a bare VM and publishes a frozen API', () => {
  assert.ok(Object.isFrozen(chess));
  assert.equal(chess.isOpen(), false);
  assert.equal(chess.open('chess-a'), false);
  assert.equal(chess.close(), false);
  assert.equal(chess.look(5, 5), false);
  assert.doesNotThrow(() => chess.draw());
  const cam = {};
  assert.equal(chess.dockCamera(cam, 1.6, 1 / 60), cam);
});

// ---------------------------------------------------------------- 象棋
test('xiangqi opening: 32 pieces, 44 legal moves, red first', () => {
  const g = R.create('xiangqi');
  assert.equal(g.board.filter(Boolean).length, 32);
  assert.equal(g.turn, 1);
  assert.equal(g.legal.length, 44);
  assert.equal(R.play(g, xq(3, 0, 4, 0)), false, 'black may not move first');
  assert.ok(R.play(g, xq(7, 1, 7, 4)));
  assert.equal(g.turn, -1);
  // Black's facing cannon gains two squares and loses its capture of the horse.
  assert.equal(g.legal.length, 45);
});

test('horse: the leg blocks (蹩马腿)', () => {
  const free = R.setup('xiangqi', [...KINGS, [5, 4, 4]]);
  assert.equal(targets(free, 5, 4).length, 8);
  const hobbled = R.setup('xiangqi', [...KINGS, [5, 4, 4], [4, 4, 7]]);
  assert.deepEqual(targets(hobbled, 5, 4), ['4,2', '4,6', '6,2', '6,6', '7,3', '7,5']);
});

test('a hobbled horse gives no check', () => {
  const pieces = [[9, 3, 1], [0, 4, -1], [2, 5, 4]];
  assert.equal(R.setup('xiangqi', pieces, -1).check, true);
  assert.equal(R.setup('xiangqi', [...pieces, [1, 5, -2]], -1).check, false);
});

test('elephant: the eye blocks (塞象眼) and the river stops it', () => {
  const blocked = R.setup('xiangqi', [...KINGS, [7, 4, 3], [6, 3, 7]]);
  assert.deepEqual(targets(blocked, 7, 4), ['5,6', '9,2', '9,6']);
  const bank = R.setup('xiangqi', [...KINGS, [5, 2, 3]]);
  assert.deepEqual(targets(bank, 5, 2), ['7,0', '7,4']);
});

test('king and guard stay in the palace', () => {
  const g = R.setup('xiangqi', [...KINGS, [9, 5, 2], [7, 4, 7]]);
  assert.deepEqual(targets(g, 9, 5), ['8,4']);
  assert.deepEqual(targets(g, 9, 3), ['8,3', '9,4']);
});

test('pawn: forward only, sideways after the river, never back', () => {
  const home = R.setup('xiangqi', [...KINGS, [6, 0, 7]]);
  assert.deepEqual(targets(home, 6, 0), ['5,0']);
  const crossed = R.setup('xiangqi', [...KINGS, [4, 4, 7]]);
  assert.deepEqual(targets(crossed, 4, 4), ['3,4', '4,3', '4,5']);
  const last = R.setup('xiangqi', [...KINGS, [0, 0, 7]]);
  assert.deepEqual(targets(last, 0, 0), ['0,1']);
});

test('rook slides, cannon needs exactly one screen to capture', () => {
  const rook = R.setup('xiangqi', [...KINGS, [5, 0, 5], [5, 3, -7], [3, 0, 7]]);
  assert.deepEqual(targets(rook, 5, 0), ['4,0', '5,1', '5,2', '5,3', '6,0', '7,0', '8,0', '9,0']);
  const g = R.create('xiangqi');
  assert.ok(g.legal.includes(xq(7, 1, 0, 1)), 'over one screen');
  assert.ok(!g.legal.includes(xq(7, 1, 2, 1)), 'not the screen itself');
  const two = R.setup('xiangqi', [...KINGS, [7, 1, 6], [5, 1, 7], [3, 1, -7], [1, 1, -4]]);
  assert.ok(two.legal.includes(xq(7, 1, 3, 1)));
  assert.ok(!two.legal.includes(xq(7, 1, 1, 1)), 'not over two');
});

test('flying general: the piece between two kings is pinned to the file', () => {
  const g = R.setup('xiangqi', [[9, 4, 1], [0, 4, -1], [5, 4, 5]]);
  assert.ok(targets(g, 5, 4).every(t => t.endsWith(',4')));
  assert.equal(R.play(g, xq(5, 4, 5, 0)), false);
  const step = R.setup('xiangqi', [[9, 3, 1], [0, 4, -1]]);
  assert.ok(!step.legal.includes(xq(9, 3, 9, 4)), 'a king may not step into the open file');
});

test('a move that leaves one\'s own king in check is refused (不能送将)', () => {
  const g = R.setup('xiangqi', [[9, 4, 1], [0, 3, -1], [5, 4, -5], [9, 0, 5]]);
  assert.equal(g.check, true);
  assert.equal(R.play(g, xq(9, 0, 8, 0)), false);
  const pin = R.setup('xiangqi', [[9, 4, 1], [0, 3, -1], [5, 4, -5], [8, 4, 2]]);
  assert.equal(pin.check, false);
  assert.deepEqual(targets(pin, 8, 4), []);
});

test('check by every kind of piece agrees with the move generator', () => {
  let seed = 7;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let n = 0; n < 12; n++) {
    const g = R.create('xiangqi');
    for (let i = 0; i < 60 && !g.over; i++) {
      R.play(g, g.legal[Math.floor(random() * g.legal.length)]);
      const king = g.board.indexOf(g.turn);
      assert.equal(R.inCheck(g.board, g.turn), R.pseudoMoves(g.board, -g.turn).some(m => m % 90 === king));
    }
  }
});

test('checkmate (绝杀) and stalemate (困毙) both win', () => {
  const mate = R.setup('xiangqi', [[9, 3, 1], [0, 4, -1], [1, 8, 5], [2, 0, 5]]);
  assert.ok(R.play(mate, xq(2, 0, 0, 0)));
  assert.deepEqual([mate.over, mate.winner, mate.reason, mate.check], [true, 1, '绝杀', true]);
  assert.equal(R.play(mate, xq(0, 4, 1, 4)), false);
  const stuck = R.setup('xiangqi', [[9, 3, 1], [0, 4, -1], [5, 5, 5], [3, 4, 7]]);
  assert.ok(R.play(stuck, xq(3, 4, 2, 4)));
  assert.deepEqual([stuck.over, stuck.winner, stuck.reason, stuck.check], [true, 1, '困毙', false]);
});

test('taking back restores the board, captures included', () => {
  const g = R.create('xiangqi'), start = plain([...g.board]);
  R.play(g, xq(7, 1, 0, 1));
  R.play(g, xq(0, 0, 0, 1));
  assert.ok(R.takeBack(g) && R.takeBack(g));
  assert.deepEqual(plain([...g.board]), start);
  assert.equal(g.turn, 1);
  assert.equal(R.takeBack(g), false);
});

// ---------------------------------------------------------------- 五子棋
test('gomoku: five in a row wins in all four directions and lights five stones', () => {
  for (const [dr, dc, r, c] of [[0, 1, 7, 3], [1, 0, 3, 7], [1, 1, 2, 2], [1, -1, 2, 12]]) {
    const g = R.create('gomoku');
    for (let i = 0; i < 5; i++) {
      assert.equal(g.over, false);
      assert.ok(R.play(g, go(r + dr * i, c + dc * i)));
      if (i < 4) assert.ok(R.play(g, go(14, i * 2)));
    }
    assert.deepEqual([g.over, g.winner, g.reason], [true, 1, '五连']);
    assert.deepEqual(plain([...g.line]).sort((a, b) => a - b),
      Array.from({ length: 5 }, (_, i) => go(r + dr * i, c + dc * i)).sort((a, b) => a - b));
    assert.equal(R.play(g, go(0, 0)), false, 'the game is over');
  }
});

test('gomoku: four is not five, rows do not wrap, a taken point is refused', () => {
  const g = R.setup('gomoku', [[0, 12, 1], [0, 13, 1], [0, 14, 1], [1, 0, 1]]);
  assert.ok(R.play(g, go(1, 1)));
  assert.equal(g.over, false);
  assert.equal(R.play(g, go(1, 1)), false);
  assert.equal(R.play(g, 225), false);
});

test('gomoku: a full board without five is a draw', () => {
  const pieces = [];
  for (let r = 0; r < 15; r++) for (let c = 0; c < 15; c++) if (r || c) pieces.push([r, c, (Math.floor(c / 2) + r) % 2 ? 1 : -1]);
  const g = R.setup('gomoku', pieces);
  assert.equal(g.over, false);
  assert.ok(R.play(g, 0));
  assert.deepEqual([g.over, g.winner, g.reason], [true, 0, '和棋']);
});

// ---------------------------------------------------------------- AI
test('AI: legal moves in both games, and the board it was given is left alone', () => {
  for (const type of ['xiangqi', 'gomoku']) {
    const g = R.create(type);
    for (let i = 0; i < 8 && !g.over; i++) {
      const was = [...g.board].join(), m = R.chooseMove(g, { depth: 2, random: () => .5 });
      assert.equal([...g.board].join(), was);
      assert.ok(R.isLegal(g, m), `${type} ply ${i}: ${m}`);
      R.play(g, m);
    }
  }
});

test('xiangqi AI: mates in one and takes a rook left hanging', () => {
  const mate = R.setup('xiangqi', [[9, 3, 1], [0, 4, -1], [1, 8, 5], [2, 0, 5]]);
  R.play(mate, R.chooseMove(mate, { depth: 3 }));
  assert.equal(mate.winner, 1);
  const gift = R.setup('xiangqi', [...KINGS, [5, 0, 5], [5, 6, -5], [9, 4, 2]]);
  assert.equal(R.chooseMove(gift, { depth: 3 }), xq(5, 0, 5, 6));
});

test('gomoku AI: completes five, blocks four, stops an open three', () => {
  const win = R.setup('gomoku', [[7, 3, 1], [7, 4, 1], [7, 5, 1], [7, 6, 1], [8, 3, -1], [8, 4, -1], [8, 5, -1], [8, 6, -1]]);
  assert.ok([go(7, 2), go(7, 7)].includes(R.chooseMove(win)));
  const block = R.setup('gomoku', [[7, 3, 1], [7, 4, 1], [7, 5, 1], [7, 6, 1], [7, 2, -1], [9, 9, -1], [10, 3, -1]], -1);
  assert.equal(R.chooseMove(block), go(7, 7));
  const three = R.setup('gomoku', [[7, 6, 1], [7, 7, 1], [7, 8, 1], [6, 6, -1], [9, 9, -1]], -1);
  assert.ok([go(7, 4), go(7, 5), go(7, 9), go(7, 10)].includes(R.chooseMove(three)));
});

test('AI thinking comes in slices', () => {
  const thought = R.think(R.create('xiangqi'), { depth: 2 });
  let pauses = 0, step;
  while (!(step = thought.next()).done) pauses++;
  assert.ok(pauses > 40, `only ${pauses} pauses`);
  assert.ok(Number.isInteger(step.value));
});

// ---------------------------------------------------------------- the shared table
const move = (game, ...a) => (game === 'gomoku' ? { op: 'move', game, r: a[0], c: a[1] }
  : { op: 'move', game, from: { r: a[0], c: a[1] }, to: { r: a[2], c: a[3] } });

test('table: seats, turn ownership, undo and the two boards', () => {
  const t = chess.createTable(), act = (who, a) => chess.act(t, who, a).ok;
  assert.equal(act('ann', move('xiangqi', 6, 0, 5, 0)), false, 'standing people do not move pieces');
  assert.ok(act('ann', { op: 'sit', seat: 'chess-a' }));
  assert.ok(act('ann', move('xiangqi', 6, 0, 5, 0)) && act('ann', move('xiangqi', 3, 0, 4, 0)), 'alone: both sides');
  assert.ok(act('ann', { op: 'reset' }));
  assert.equal(act('bob', { op: 'sit', seat: 'chess-a' }), false);
  assert.ok(act('bob', { op: 'sit', seat: 'chess-b' }));
  assert.equal(act('bob', move('xiangqi', 3, 0, 4, 0)), false, 'red first');
  assert.ok(act('ann', move('xiangqi', 6, 0, 5, 0)));
  assert.equal(act('ann', move('xiangqi', 5, 0, 4, 0)), false, 'one move each');
  assert.ok(act('bob', move('xiangqi', 3, 0, 4, 0)));
  assert.ok(act('ann', { op: 'undo' }), 'my last move, and the answer to it');
  assert.equal(chess.snapshot(t).moves.length, 0);
  assert.equal(act('carl', { op: 'mode', game: 'gomoku' }), false);
  assert.ok(act('ann', move('xiangqi', 6, 0, 5, 0)) && act('bob', { op: 'mode', game: 'gomoku' }));
  assert.equal(act('ann', move('xiangqi', 3, 0, 4, 0)), false, 'a move for the other board');
  assert.ok(act('ann', move('gomoku', 7, 7)));
  assert.ok(act('ann', { op: 'mode', game: 'xiangqi' }));
  assert.equal(chess.snapshot(t).moves.length, 1, 'each board keeps its game');
  assert.ok(act('ann', { op: 'stand' }));
  assert.equal(chess.snapshot(t).seats['chess-a'], null);
});

test('table: a snapshot restores the same position, a damaged one stops at the first illegal move', () => {
  const t = chess.createTable();
  chess.act(t, 'ann', { op: 'sit', seat: 'chess-a' });
  for (const a of [[7, 1, 7, 4], [0, 1, 2, 2], [7, 4, 3, 4]]) assert.ok(chess.act(t, 'ann', move('xiangqi', ...a)).ok);
  const back = chess.restore(plain(chess.snapshot(t)));
  assert.equal([...back.games.xiangqi.board].join(), [...t.games.xiangqi.board].join());
  assert.equal(back.games.xiangqi.turn, -1);
  assert.equal(back.games.xiangqi.check, false, 'a cannon with no screen gives no check');
  const bad = chess.restore({ mode: 'xiangqi', moves: [xq(7, 1, 7, 4), 12345, 0] });
  assert.equal(bad.games.xiangqi.moves.length, 1);
  assert.doesNotThrow(() => chess.restore(null));
});

test('client: a spectator follows the relay table and sees who sits where', () => {
  const sent = [];
  const c = load({ setTimeout, clearTimeout, houseNet: { selfId: () => 'guest-3', sendChessAction: a => { sent.push(a); return true; } } }).houseChess;
  c.applyRemote({ rev: 3, mode: 'xiangqi', seats: { 'chess-a': 'host-1', 'chess-b': 'guest-2' }, moves: [xq(7, 1, 7, 4)] });
  assert.equal(c.state().linked, true);
  assert.equal(c.state().moves.length, 1);
  assert.equal(c.seatCoords('host-1').z > c.seatCoords('guest-2').z, true);
  assert.equal(c.seatCoords('guest-3'), null);
  c.applyRemote({ rev: 4, mode: 'xiangqi', seats: { 'chess-a': 'host-1', 'chess-b': 'guest-2' }, moves: [xq(7, 1, 7, 4), xq(0, 1, 2, 2)] });
  assert.equal(c.state().moves.length, 2);
  c.applyRemote({ rev: 5, mode: 'gomoku', seats: { 'chess-a': 'host-1', 'chess-b': null }, moves: [112] });
  assert.equal(c.state().mode, 'gomoku');
  assert.equal(c.seatCoords('guest-2'), null);
  assert.equal(c.nearSeat(-5.45, 3.7), 'chess-b', 'only the free seat is offered');
  c.applyRemote(null);
  assert.equal(c.state().linked, false);
  assert.equal(c.seatCoords('host-1'), null);
  assert.deepEqual(plain(c.state().moves), [112], 'the board stays as it was');
  assert.equal(sent.length, 0);
});

// ---------------------------------------------------------------- the room
test('seated view: the whole board and the friend\'s face are in frame, and a ray finds its cell', () => {
  const project = (pose, p) => {
    const n = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0), v3 = q => [q.x, q.y, q.z];
    const eye = v3(pose.eye), f = n(v3(pose.target).map((v, i) => v - eye[i])), r = n(cross(f, [0, 1, 0])), u = cross(r, f);
    const d = p.map((v, i) => v - eye[i]), depth = dot(d, f), k = Math.tan(pose.fov / 2);
    return { x: dot(d, r) / (depth * k * pose.aspect), y: dot(d, u) / (depth * k), depth };
  };
  for (const seat of ['chess-a', 'chess-b']) {
    for (const aspect of [16 / 9, 4 / 3, 1]) {
      const pose = chess.seatPose(seat, aspect), friend = chess.PLACE[seat === 'chess-a' ? 'chess-b' : 'chess-a'];
      for (const cell of [0, 8, 81, 89]) {
        const { x, z } = chess.spot('xiangqi', cell), at = project(pose, [x, .94, z]);
        assert.ok(at.depth > 0 && Math.abs(at.x) < 1 && Math.abs(at.y) < 1, `${seat} ${aspect} cell ${cell}: ${at.x}, ${at.y}`);
      }
      const face = project(pose, [friend.x, 1.5, friend.z]);
      assert.ok(Math.abs(face.x) < .1 && face.y > 0 && face.y < 1, `${seat} ${aspect} face ${face.y}`);
      for (const cell of [0, 13, 44, 62, 89]) {
        const { x, z } = chess.spot('xiangqi', cell), at = project(pose, [x, .915 + .034 * .8, z]);
        assert.equal(chess.cellUnder(at.x, at.y, pose), cell);
      }
    }
  }
  assert.equal(chess.cellAt('gomoku', -6.5, 2.5), 112);
  assert.equal(chess.cellAt('gomoku', -5, 2.5), null);
});

test('placement: villa footprints match, nothing overlaps, the seats can be reached', () => {
  const villa = vm.runInContext('houseIndoorVilla', load({}, ['indoor-fx.js', 'indoor-villa.js']));
  const study = plain(villa.LAYOUT.footprints['日记室']), mine = plain(chess.FOOT);
  for (const [name, rect] of Object.entries(mine)) assert.deepEqual(study[name], rect);
  const all = Object.entries(study);
  for (const [name, a] of Object.entries(mine)) for (const [other, b] of all) {
    if (name === other) continue;
    assert.ok(a[1] <= b[0] || b[1] <= a[0] || a[3] <= b[2] || b[3] <= a[2], `${name} overlaps ${other}`);
  }
  for (const seat of ['chess-a', 'chess-b']) {
    for (const side of [-1.05, 1.05]) {
      const x = chess.PLACE[seat].x + side, z = chess.PLACE[seat].z;
      assert.equal(villa.blocksRoom('日记室', x, z), false);
      assert.equal(chess.nearSeat(x, z), seat);
    }
    assert.equal(villa.blocksRoom('日记室', chess.PLACE[seat].x, chess.PLACE[seat].z), true);
  }
  assert.equal(villa.blocksRoom('日记室', -10.5, 0), false, 'the doorway is clear');
  assert.equal(chess.nearSeat(0, 2), null);
  assert.equal(villa.roomPropsFor('日记室').filter(p => p[0] === 'chess').length, 3);
});

test('the page loads the script once, before home.js', () => {
  const html = read('index.html'), line = '<script src="study-chess.js"></script>';
  assert.equal(html.split(line).length, 2);
  assert.ok(html.indexOf(line) < html.indexOf('<script src="home.js"></script>'));
});

// ---------------------------------------------------------------- protocol and relay
test('protocol: chess_action is rebuilt from known fields only', () => {
  const p = load({ URL }, ['net-protocol.js']).houseNetProtocol;
  const check = a => plain(p.validateClientMessage({ v: 1, type: 'chess_action', ...a }));
  assert.deepEqual(check({ op: 'move', game: 'xiangqi', from: { r: 9, c: 8, x: 1 }, to: { r: 0, c: 0 }, junk: 'x' }).msg,
    { v: 1, type: 'chess_action', op: 'move', game: 'xiangqi', from: { r: 9, c: 8 }, to: { r: 0, c: 0 } });
  assert.deepEqual(check({ op: 'move', game: 'gomoku', r: 14, c: 14 }).msg,
    { v: 1, type: 'chess_action', op: 'move', game: 'gomoku', r: 14, c: 14 });
  assert.ok(check({ op: 'sit', seat: 'chess-b' }).ok && check({ op: 'stand' }).ok && check({ op: 'undo' }).ok);
  for (const bad of [{ op: 'win' }, { op: 'sit', seat: 'seat-0' }, { op: 'mode', game: 'go' }, { op: 'move', game: 'gomoku', r: 15, c: 0 },
    { op: 'move', game: 'xiangqi', from: { r: 0, c: 9 }, to: { r: 0, c: 0 } }, { op: 'move', game: 'xiangqi', from: { r: 1.5, c: 1 }, to: { r: 0, c: 0 } },
    { op: 'move', game: 'xiangqi' }, {}]) assert.equal(check(bad).ok, false, JSON.stringify(bad));
});

const STUDY = '日记室';
function client(url) {
  const ws = new WebSocket(url), seen = [], waiting = [];
  ws.addEventListener('message', e => {
    const msg = JSON.parse(e.data), i = waiting.findIndex(w => w.want(msg));
    if (i >= 0) waiting.splice(i, 1)[0].done(msg); else seen.push(msg);
  });
  let seq = 0;
  return {
    seen,
    ready: new Promise((done, fail) => { ws.addEventListener('open', done); ws.addEventListener('error', fail); }),
    send: m => ws.send(JSON.stringify({ v: 1, ...m })),
    act(a) { this.send({ type: 'chess_action', ...a }); },
    walk(room) { this.send({ type: 'presence', seq: ++seq, room, x: 0, z: 0, yaw: 0, moving: false, seatId: null }); },
    // The first message, already here or still to come, that fits.
    next(type, fits = () => true) {
      const want = m => m.type === type && fits(m), i = seen.findIndex(want);
      if (i >= 0) return Promise.resolve(seen.splice(i, 1)[0]);
      return new Promise((done, fail) => {
        const timer = setTimeout(() => fail(new Error('no ' + type)), 3000);
        waiting.push({ want, done: m => { clearTimeout(timer); done(m); } });
      });
    },
    // Everything sent before this has been answered.
    async settled() { const t0 = Math.random(); this.send({ type: 'ping', t0 }); await this.next('pong', m => m.t0 === t0); },
    close: () => ws.close(),
  };
}
const boards = c => c.seen.filter(m => m.type === 'chess_state');

test('relay: two players, a live onlooker, a latecomer, and the closed door', { skip: typeof WebSocket !== 'function' && 'needs the WebSocket client of Node 22' }, async t => {
  const relay = createRelayServer({ port: 0 }), { address, port } = await relay.start();
  const people = [];
  t.after(async () => { people.forEach(p => p.close()); await relay.close(); });
  const arrive = async () => { const p = client(`ws://${address}:${port}/ws`); people.push(p); await p.ready; return p; };

  const host = await arrive();
  host.send({ type: 'create_room', name: '房主', shirt: '#e52521', allowedRooms: [STUDY] });
  const made = await host.next('room_created');
  assert.equal(made.chess.mode, 'xiangqi');
  const enter = async (name, allowedRooms) => {
    const guest = await arrive();
    guest.send({ type: 'knock', roomId: made.roomId, inviteCode: made.inviteCode, name, shirt: '#2255cc' });
    const { knockId } = await host.next('knock_request');
    host.send({ type: 'admit', knockId, allowedRooms });
    return Object.assign(guest, { welcome: await guest.next('welcome') });
  };
  const rival = await enter('对手', [STUDY]), onlooker = await enter('观众', [STUDY]), outsider = await enter('门外', []);
  assert.deepEqual(rival.welcome.chess.moves, []);
  assert.equal(outsider.welcome.chess, null);
  const every = async (want, list = [host, rival, onlooker]) => {
    const got = await Promise.all(list.map(p => p.next('chess_state', m => want(m.chess))));
    return got[0].chess;
  };

  // Seats. Nobody sits down from another room.
  rival.act({ op: 'sit', seat: 'chess-b' });
  assert.equal((await rival.next('chess_state')).chess.seats['chess-b'], null);
  for (const p of [host, rival, onlooker]) p.walk(STUDY);
  host.act({ op: 'sit', seat: 'chess-a' });
  await every(c => c.seats['chess-a'] === made.peerId);
  rival.act({ op: 'sit', seat: 'chess-b' });
  await every(c => c.seats['chess-b'] === rival.welcome.peerId);

  // Turns belong to their players; the refusal goes to the sender alone.
  rival.act(move('xiangqi', 3, 0, 4, 0));
  assert.equal((await rival.next('chess_state')).chess.moves.length, 0);
  onlooker.act(move('xiangqi', 6, 0, 5, 0));
  assert.equal((await onlooker.next('chess_state')).chess.moves.length, 0);
  host.act(move('xiangqi', 7, 1, 7, 4));
  assert.deepEqual((await every(c => c.moves.length === 1)).moves, [xq(7, 1, 7, 4)]);
  rival.act(move('xiangqi', 0, 1, 2, 2));
  await every(c => c.moves.length === 2);
  await host.settled();
  assert.equal(boards(host).length, 0, 'no stray states');

  // A latecomer finds the game as it stands.
  const late = await enter('迟到', [STUDY]);
  assert.deepEqual(late.welcome.chess.moves, [xq(7, 1, 7, 4), xq(0, 1, 2, 2)]);
  assert.equal(late.welcome.chess.seats['chess-a'], made.peerId);

  // Undo, the other game, a new game.
  host.act({ op: 'undo' });
  await every(c => c.moves.length === 0);
  rival.act({ op: 'mode', game: 'gomoku' });
  await every(c => c.mode === 'gomoku');
  host.act(move('gomoku', 7, 7));
  assert.deepEqual((await every(c => c.moves.length === 1)).moves, [go(7, 7)]);
  host.act({ op: 'reset' });
  await every(c => c.mode === 'gomoku' && !c.moves.length);

  // Not allowed in: hears nothing, changes nothing.
  outsider.walk(STUDY);
  outsider.act({ op: 'sit', seat: 'chess-a' });
  await outsider.settled();
  assert.equal(boards(outsider).length, 0);

  // Leaving the room frees the seat; so does closing the study, and nobody but the open doors is told.
  rival.walk('大厅');
  await every(c => c.seats['chess-b'] === null);
  host.send({ type: 'update_rooms', allowedRooms: [] });
  await rival.next('rooms_updated');
  host.act({ op: 'sit', seat: 'chess-b' });
  await host.settled();
  await onlooker.settled();
  assert.equal(boards(host).length + boards(onlooker).length, 0);
  host.send({ type: 'update_rooms', allowedRooms: [STUDY] });
  assert.equal((await onlooker.next('chess_state')).chess.seats['chess-a'], null);
});
