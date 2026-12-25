// The game table in the study: 中国象棋 and 五子棋 on one real 3D board, played from a first-person seat.
//   1. rules + AI   pure, no DOM and no GL
//   2. shared table seats, turn ownership, undo; server/relay.mjs runs this very code
//   3. the room     geometry, seated camera, picking, sounds, the small bar
// Classic script; nothing runs at load.
'use strict';

const houseChess = (() => {
  // ================================================================ 1. rules
  // Sides: 1 = red (象棋) / black stones (五子棋), moves first; -1 = the other one.
  // 象棋: 90 cells, r 0..9 from black's back rank (north) to red's, c 0..8 west to east.
  const KING = 1, GUARD = 2, ELEPHANT = 3, HORSE = 4, ROOK = 5, CANNON = 6, PAWN = 7;
  const START = Object.freeze([-5, -4, -3, -2, -1, -2, -3, -4, -5]);
  const GAMES = Object.freeze(['xiangqi', 'gomoku']);
  const MAX_PLIES = 400, SIZE = 15;
  const LINE = [[0, 1], [1, 0], [0, -1], [-1, 0]];
  const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  // Horse: [dr, dc, leg dr, leg dc], the leg beside the horse it leaves from.
  const JUMP = [[-2, -1, -1, 0], [-2, 1, -1, 0], [2, -1, 1, 0], [2, 1, 1, 0], [-1, -2, 0, -1], [1, -2, 0, -1], [-1, 2, 0, 1], [1, 2, 0, 1]];

  function startBoard() {
    const b = new Int8Array(90);
    for (let c = 0; c < 9; c++) { b[c] = START[c]; b[81 + c] = -START[c]; }
    for (const c of [1, 7]) { b[18 + c] = -CANNON; b[63 + c] = CANNON; }
    for (let c = 0; c < 9; c += 2) { b[27 + c] = -PAWN; b[54 + c] = PAWN; }
    return b;
  }
  const inPalace = (r, c, side) => c >= 3 && c <= 5 && (side > 0 ? r >= 7 && r <= 9 : r >= 0 && r <= 2);
  const ownHalf = (r, side) => (side > 0 ? r >= 5 : r <= 4);

  // Every move by the shape of the pieces, as from * 90 + to. A king facing the other king along an open file
  // "captures" it, so a move that leaves the kings facing is answered like any other check.
  function pseudoMoves(b, side, out = []) {
    for (let s = 0; s < 90; s++) {
      const p = b[s] * side;
      if (p <= 0) continue;
      const c = s % 9, r = (s - c) / 9, from = s * 90;
      const step = (y, x) => { if (b[y * 9 + x] * side <= 0) out.push(from + y * 9 + x); };
      if (p === KING) {
        for (const [dr, dc] of LINE) if (inPalace(r + dr, c + dc, side)) step(r + dr, c + dc);
        for (let y = r - side; y >= 0 && y <= 9; y -= side) {
          const q = b[y * 9 + c];
          if (!q) continue;
          if (q === -side * KING) out.push(from + y * 9 + c);
          break;
        }
      } else if (p === GUARD) {
        for (const [dr, dc] of DIAG) if (inPalace(r + dr, c + dc, side)) step(r + dr, c + dc);
      } else if (p === ELEPHANT) {
        for (const [dr, dc] of DIAG) {
          const y = r + dr * 2, x = c + dc * 2;
          if (y < 0 || y > 9 || x < 0 || x > 8 || !ownHalf(y, side) || b[(r + dr) * 9 + c + dc]) continue;   // 塞象眼
          step(y, x);
        }
      } else if (p === HORSE) {
        for (const [dr, dc, lr, lc] of JUMP) {
          const y = r + dr, x = c + dc;
          if (y < 0 || y > 9 || x < 0 || x > 8 || b[(r + lr) * 9 + c + lc]) continue;                          // 蹩马腿
          step(y, x);
        }
      } else if (p === PAWN) {
        if (r - side >= 0 && r - side <= 9) step(r - side, c);
        if (!ownHalf(r, side)) {
          if (c > 0) step(r, c - 1);
          if (c < 8) step(r, c + 1);
        }
      } else {
        for (const [dr, dc] of LINE) {
          let screen = false;
          for (let y = r + dr, x = c + dc; y >= 0 && y <= 9 && x >= 0 && x <= 8; y += dr, x += dc) {
            const q = b[y * 9 + x];
            if (!q) { if (!screen) out.push(from + y * 9 + x); continue; }
            if (p === ROOK) { if (q * side < 0) out.push(from + y * 9 + x); break; }
            if (screen) { if (q * side < 0) out.push(from + y * 9 + x); break; }
            screen = true;
          }
        }
      }
    }
    return out;
  }

  // Is this side's king attacked, the flying general included? Looks outwards from the king.
  function inCheck(b, side) {
    const k = b.indexOf(side * KING);
    if (k < 0) return true;
    const c = k % 9, r = (k - c) / 9, foe = -side;
    for (const [dr, dc] of LINE) {
      let seen = 0;
      for (let y = r + dr, x = c + dc, n = 1; y >= 0 && y <= 9 && x >= 0 && x <= 8; y += dr, x += dc, n++) {
        const q = b[y * 9 + x] * foe;
        if (!q) continue;
        if (++seen === 1) {
          if (q === ROOK || q === KING && !dc) return true;
          if (q === PAWN && n === 1 && (dc ? !ownHalf(y, foe) : y - foe === r)) return true;
        } else { if (q === CANNON) return true; break; }
      }
    }
    for (const [dr, dc] of JUMP) {
      const y = r + dr, x = c + dc;
      if (y < 0 || y > 9 || x < 0 || x > 8 || b[y * 9 + x] !== foe * HORSE) continue;
      const leg = Math.abs(dr) === 2 ? (r + dr / 2) * 9 + x : y * 9 + c + dc / 2;
      if (!b[leg]) return true;
    }
    return false;
  }
  function legalMoves(b, side) {
    return pseudoMoves(b, side).filter(m => {
      const to = m % 90, from = (m - to) / 90, taken = b[to];
      if (taken === -side * KING) return false;
      b[to] = b[from]; b[from] = 0;
      const ok = !inCheck(b, side);
      b[from] = b[to]; b[to] = taken;
      return ok;
    });
  }

  // Five (or more) in a row through this stone: the five cells to light up, or null.
  function fiveThrough(b, at) {
    const side = b[at], c = at % SIZE, r = (at - c) / SIZE;
    if (!side) return null;
    for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      const same = n => {
        const y = r + dr * n, x = c + dc * n;
        return y >= 0 && y < SIZE && x >= 0 && x < SIZE && b[y * SIZE + x] === side;
      };
      let lo = 0, hi = 0;
      while (same(lo - 1)) lo--;
      while (same(hi + 1)) hi++;
      if (hi - lo < 4) continue;
      const first = Math.max(lo, Math.min(hi - 4, -2));
      return Array.from({ length: 5 }, (_, i) => (r + dr * (first + i)) * SIZE + c + dc * (first + i));
    }
    return null;
  }

  function settle(g) {
    g.over = false; g.winner = 0; g.reason = ''; g.check = false; g.line = null;
    if (g.type === 'xiangqi') {
      g.legal = legalMoves(g.board, g.turn);
      g.check = inCheck(g.board, g.turn);
      if (!g.legal.length) { g.over = true; g.winner = -g.turn; g.reason = g.check ? '绝杀' : '困毙'; }
      else if (g.moves.length >= MAX_PLIES) { g.over = true; g.reason = '和棋'; }
    } else {
      const last = g.moves[g.moves.length - 1];
      g.line = last === undefined ? null : fiveThrough(g.board, last);
      if (g.line) { g.over = true; g.winner = g.board[last]; g.reason = '五连'; }
      else if (!g.board.includes(0)) { g.over = true; g.reason = '和棋'; }
    }
    return g;
  }
  function create(type) {
    const xq = type !== 'gomoku';
    return settle({ type: xq ? 'xiangqi' : 'gomoku', board: xq ? startBoard() : new Int8Array(SIZE * SIZE), turn: 1, moves: [], taken: [] });
  }
  // A position by hand: [[r, c, piece], ...]; the sign of the piece is its side.
  function setup(type, pieces, turn = 1) {
    const g = create(type), wide = g.type === 'xiangqi' ? 9 : SIZE;
    g.board.fill(0);
    for (const [r, c, p] of pieces) g.board[r * wide + c] = p;
    g.turn = turn;
    return settle(g);
  }
  function isLegal(g, m) {
    if (g.over || !Number.isInteger(m)) return false;
    return g.type === 'xiangqi' ? g.legal.includes(m) : m >= 0 && m < SIZE * SIZE && g.board[m] === 0;
  }
  function play(g, m) {
    if (!isLegal(g, m)) return false;
    if (g.type === 'xiangqi') {
      const to = m % 90, from = (m - to) / 90;
      g.taken.push(g.board[to]);
      g.board[to] = g.board[from]; g.board[from] = 0;
    } else g.board[m] = g.turn;
    g.moves.push(m);
    g.turn = -g.turn;
    settle(g);
    return true;
  }
  function takeBack(g) {
    if (!g.moves.length) return false;
    const m = g.moves.pop();
    if (g.type === 'xiangqi') {
      const to = m % 90, from = (m - to) / 90;
      g.board[from] = g.board[to]; g.board[to] = g.taken.pop();
    } else g.board[m] = 0;
    g.turn = -g.turn;
    settle(g);
    return true;
  }
  // {from:{r,c}, to:{r,c}} or {r,c}, as they travel, to a move number.
  const encode = (type, a) => (type === 'xiangqi' ? (a.from.r * 9 + a.from.c) * 90 + a.to.r * 9 + a.to.c : a.r * SIZE + a.c);
  function decode(type, m) {
    const at = (i, wide) => ({ r: Math.floor(i / wide), c: i % wide });
    return type === 'xiangqi' ? { from: at(Math.floor(m / 90), 9), to: at(m % 90, 9) } : at(m, SIZE);
  }

  // ---------------------------------------------------------------- AI: 象棋
  // Alpha-beta over pseudo moves: taking the king ends a line, which makes mate and stalemate the same loss.
  const WORTH = [0, 10000, 200, 200, 430, 1000, 460, 100], MATE = 100000;
  let squares = null;
  // Piece-square tables from red's chair; black reads them turned round.
  function pieceSquares() {
    if (squares) return squares;
    squares = WORTH.map(() => new Int16Array(90));
    for (let s = 0; s < 90; s++) {
      const c = s % 9, adv = 9 - (s - c) / 9, mid = Math.abs(c - 4);
      squares[KING][s] = -20 * adv - 8 * mid;
      squares[GUARD][s] = 200 + (mid === 0 ? 10 : 0);
      squares[ELEPHANT][s] = 200 + (mid === 0 ? 14 : 0);
      squares[HORSE][s] = 430 + 22 - 5 * mid + (adv >= 3 && adv <= 7 ? 20 : 0) - (adv === 0 ? 24 : 0);
      squares[ROOK][s] = 1000 + (adv > 0 ? 12 : 0) + (mid === 1 ? 10 : 0) + (adv >= 5 ? 14 : 0);
      squares[CANNON][s] = 460 + (mid === 0 && adv <= 3 ? 26 : 0) + (adv === 2 ? 8 : 0) - 2 * mid;
      squares[PAWN][s] = adv <= 4 ? 100 + (adv === 4 ? 10 : 0) + (mid === 0 ? 8 : 0) : 200 + 34 - 7 * mid + (adv === 9 ? -70 : adv >= 6 ? 14 : 0);
    }
    return squares;
  }
  function evaluate(b, side) {
    const T = pieceSquares();
    let sum = 0;
    for (let s = 0; s < 90; s++) {
      const p = b[s];
      if (!p) continue;
      const own = p > 0 ? 1 : -1, kind = p * own;
      let v = T[kind][own > 0 ? s : 89 - s];
      if (kind === HORSE || kind === ROOK) {                 // mobility
        const c = s % 9, r = (s - c) / 9;
        for (const [dr, dc] of LINE) {
          let y = r + dr, x = c + dc, n = 0;
          const far = kind === ROOK ? 9 : 1;
          while (n < far && y >= 0 && y <= 9 && x >= 0 && x <= 8 && !b[y * 9 + x]) { n++; y += dr; x += dc; }
          v += kind === ROOK ? n * 2 : n * 8;
        }
      }
      sum += own * v;
    }
    return sum * side;
  }
  const gain = (b, m) => {                                   // MVV-LVA
    const to = m % 90, prey = Math.abs(b[to]);
    return prey ? 10 * WORTH[prey] - WORTH[Math.abs(b[(m - to) / 90])] / 10 : 0;
  };
  const ordered = (b, moves) => moves.map(m => [gain(b, m), m]).sort((x, y) => y[0] - x[0]).map(x => x[1]);
  const takesKing = (b, moves) => moves.some(m => Math.abs(b[m % 90]) === KING);

  function quiet(b, side, alpha, beta, ply, left) {
    const moves = pseudoMoves(b, side);
    if (takesKing(b, moves)) return MATE - ply;
    const stand = evaluate(b, side);
    if (stand >= beta || left === 0) return stand;
    if (stand > alpha) alpha = stand;
    let best = stand;
    for (const m of ordered(b, moves.filter(x => b[x % 90]))) {
      const to = m % 90, from = (m - to) / 90, prey = b[to];
      b[to] = b[from]; b[from] = 0;
      const v = -quiet(b, -side, -beta, -alpha, ply + 1, left - 1);
      b[from] = b[to]; b[to] = prey;
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    return best;
  }
  function search(b, side, depth, alpha, beta, ply) {
    if (depth <= 0) return quiet(b, side, alpha, beta, ply, 3);
    const moves = pseudoMoves(b, side);
    if (takesKing(b, moves)) return MATE - ply;
    let best = -MATE;
    for (const m of ordered(b, moves)) {
      const to = m % 90, from = (m - to) / 90, prey = b[to];
      b[to] = b[from]; b[from] = 0;
      const v = -search(b, -side, depth - 1, -beta, -alpha, ply + 1);
      b[from] = b[to]; b[to] = prey;
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    return best;
  }
  // The same search, pausing between the moves of its upper levels so a frame can be drawn.
  function* searchSliced(b, side, depth, alpha, beta, ply) {
    if (depth < 2) return search(b, side, depth, alpha, beta, ply);
    const moves = pseudoMoves(b, side);
    if (takesKing(b, moves)) return MATE - ply;
    let best = -MATE;
    for (const m of ordered(b, moves)) {
      const to = m % 90, from = (m - to) / 90, prey = b[to];
      b[to] = b[from]; b[from] = 0;
      const v = -(yield* searchSliced(b, -side, depth - 1, -beta, -alpha, ply + 1));
      b[from] = b[to]; b[to] = prey;
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
      yield;
    }
    return best;
  }
  const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  function* thinkXiangqi(g, { depth = 3, budget = Infinity, random = Math.random } = {}) {
    const b = Int8Array.from(g.board), side = g.turn, until = now() + budget;
    // Positions this game has already seen: walking back into one is a last choice.
    const seen = new Set(), old = Int8Array.from(g.board);
    for (let i = g.moves.length - 1; i >= 0 && i > g.moves.length - 14; i--) {
      seen.add(old.join());
      const to = g.moves[i] % 90, from = (g.moves[i] - to) / 90;
      old[from] = old[to]; old[to] = g.taken[i];
    }
    let list = g.legal.map(m => ({ m, score: gain(b, m) + random() })).sort((x, y) => y.score - x.score);
    if (!list.length) return null;
    let best = list[0].m;
    for (let d = 1; d <= depth; d++) {
      let alpha = -Infinity, pick = null;
      for (const item of list) {
        if (d > 1 && now() > until) return pick ?? best;     // the last best was looked at first, so this is no worse
        const to = item.m % 90, from = (item.m - to) / 90, prey = b[to];
        b[to] = b[from]; b[from] = 0;
        let v = -(yield* searchSliced(b, -side, d - 1, -Infinity, -alpha, 1));
        if (seen.has(b.join())) v -= 80;
        b[from] = b[to]; b[to] = prey;
        item.score = v;
        if (v > alpha) { alpha = v; pick = item.m; }
        yield;
      }
      best = pick ?? best;
      list = [list.find(x => x.m === best), ...list.filter(x => x.m !== best).sort((x, y) => y.score - x.score)];
      if (alpha > MATE - 50) break;
    }
    return best;
  }

  // ---------------------------------------------------------------- AI: 五子棋
  // What a stone of `side` at (r, c) makes along one line: nine cells, 0 empty, 1 own, 2 closed.
  const cells = new Int8Array(9);
  function winningCells() {
    let found = 0, five = false;
    for (let s = 0; s < 5; s++) {
      let own = 0, hole = -1, closed = false;
      for (let i = s; i < s + 5; i++) {
        if (cells[i] === 1) own++; else if (cells[i] === 2) { closed = true; break; } else hole = i;
      }
      if (closed) continue;
      if (own === 5) five = true; else if (own === 4) found |= 1 << hole;
    }
    let n = 0;
    for (; found; found &= found - 1) n++;
    return five ? 9 : n;
  }
  // The attack a stone here starts: five 1e7; open four, double four or four + live three 1e6; double three 1e5.
  function attack(b, at, side) {
    const c = at % SIZE, r = (at - c) / SIZE;
    let fours = 0, open = false, threes = 0, soft = 0;
    for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      let near = 0;
      for (let i = 0; i < 9; i++) {
        const y = r + dr * (i - 4), x = c + dc * (i - 4);
        const v = y < 0 || y >= SIZE || x < 0 || x >= SIZE ? 2 : b[y * SIZE + x];
        cells[i] = i === 4 || v === side ? 1 : v === 0 ? 0 : 2;
        near += cells[i] === 1 ? 1 : 0;
      }
      const wins = winningCells();
      if (wins === 9) return 1e7;
      if (wins >= 2) { open = true; continue; }
      if (wins === 1) { fours++; continue; }
      if (near >= 3) {
        let live = false;
        for (let i = 1; i < 8 && !live; i++) {
          if (cells[i]) continue;
          cells[i] = 1;
          live = winningCells() >= 2;
          cells[i] = 0;
        }
        if (live) { threes++; continue; }
      }
      for (let s = 0; s < 5; s++) {
        let own = 0;
        for (let i = s; i < s + 5; i++) { if (cells[i] === 2) { own = 0; break; } own += cells[i]; }
        soft += own * own * own;
      }
    }
    if (open || fours > 1 || fours && threes) return 1e6;
    if (threes > 1) return 1e5;
    return fours * 3000 + threes * 2600 + soft * 4;
  }
  function nearby(b) {
    const out = [];
    for (let s = 0; s < b.length; s++) {
      if (b[s]) continue;
      const c = s % SIZE, r = (s - c) / SIZE;
      let close = false;
      for (let y = Math.max(0, r - 2); y <= Math.min(SIZE - 1, r + 2) && !close; y++) {
        for (let x = Math.max(0, c - 2); x <= Math.min(SIZE - 1, c + 2); x++) if (b[y * SIZE + x]) { close = true; break; }
      }
      if (close) out.push(s);
    }
    return out;
  }
  const parry = v => (v >= 1e7 ? 5e6 : v >= 1e6 ? 3e5 : v >= 1e5 ? 4e4 : v * .8);
  function* thinkGomoku(g, { random = Math.random } = {}) {
    const b = Int8Array.from(g.board), side = g.turn, spots = nearby(b);
    if (!spots.length) return b[112] === 0 ? 112 : b.indexOf(0);
    const list = [];
    for (const s of spots) {
      const mine = attack(b, s, side), theirs = attack(b, s, -side);
      const middle = 14 - Math.abs(s % SIZE - 7) - Math.abs(Math.floor(s / SIZE) - 7);
      list.push({ s, mine, score: mine + parry(theirs) + middle + random() });
      if (list.length % 24 === 0) yield;
    }
    list.sort((x, y) => y.score - x.score);
    if (list[0].score >= 5e6) return list[0].s;              // five now, or stop theirs
    let best = list[0].s, top = -Infinity;
    for (const item of list.slice(0, 12)) {                  // their best answer to each good move
      b[item.s] = side;
      let reply = 0;
      for (const s of nearby(b)) reply = Math.max(reply, attack(b, s, -side));
      b[item.s] = 0;
      const v = item.mine >= 1e6 && reply < 1e7 ? 1e7 + item.score : item.score - reply * .9;
      if (v > top) { top = v; best = item.s; }
      yield;
    }
    return best;
  }
  const think = (g, options) => (g.type === 'xiangqi' ? thinkXiangqi(g, options) : thinkGomoku(g, options));
  // The whole thought at once (tests).
  function chooseMove(g, options) {
    if (g.over) return null;
    const thought = think(g, options);
    for (;;) { const step = thought.next(); if (step.done) return step.value; }
  }

  // ================================================================ 2. the shared table
  const SEATS = Object.freeze(['chess-a', 'chess-b']);
  const sideOf = seat => (seat === 'chess-a' ? 1 : -1);
  const createTable = () => ({ rev: 0, mode: 'xiangqi', seats: { 'chess-a': null, 'chess-b': null },
    games: { xiangqi: create('xiangqi'), gomoku: create('gomoku') } });
  const gameOf = table => table.games[table.mode];
  const seatOf = (table, who) => SEATS.find(s => who && table.seats[s] === who) || null;
  // Who may move for this side: its own player, or the only player at the table (alone, or against the AI).
  function mayMove(table, who, side) {
    const seat = seatOf(table, who);
    if (!seat) return false;
    return sideOf(seat) === side || !table.seats[SEATS.find(s => s !== seat)];
  }
  // One action by one person. Changes the table only when it answers { ok: true }.
  function act(table, who, action) {
    const no = error => ({ ok: false, error });
    if (!who || !action) return no('who');
    const seat = seatOf(table, who), done = () => { table.rev++; return { ok: true }; };
    if (action.op === 'sit') {
      if (!SEATS.includes(action.seat)) return no('seat');
      if (table.seats[action.seat] && table.seats[action.seat] !== who) return no('taken');
      if (seat === action.seat) return { ok: true };
      if (seat) table.seats[seat] = null;
      table.seats[action.seat] = who;
      return done();
    }
    if (!seat) return no('not seated');
    const g = gameOf(table);
    switch (action.op) {
      case 'stand': table.seats[seat] = null; return done();
      case 'mode':
        if (!GAMES.includes(action.game)) return no('game');
        table.mode = action.game;                            // the other board keeps its own game
        return done();
      case 'reset': table.games[table.mode] = create(table.mode); return done();
      case 'undo': {
        if (!g.moves.length) return no('empty');
        const pair = !!table.seats[SEATS.find(s => s !== seat)];
        // Between two people: back to the last move of whoever asks.
        const steps = pair ? (g.turn === sideOf(seat) ? 2 : 1) : action.n === 2 ? 2 : 1;
        if (pair && steps > g.moves.length) return no('empty');
        for (let i = 0; i < steps; i++) takeBack(g);
        return done();
      }
      case 'move': {
        if (action.game !== table.mode) return no('game');
        if (!mayMove(table, who, g.turn)) return no('turn');
        return play(g, encode(table.mode, action)) ? done() : no('illegal');
      }
      default: return no('op');
    }
  }
  const snapshot = table => ({ rev: table.rev, mode: table.mode, seats: { ...table.seats }, moves: gameOf(table).moves.slice() });
  function restore(state) {
    const table = createTable();
    table.mode = GAMES.includes(state?.mode) ? state.mode : 'xiangqi';
    table.rev = Number.isInteger(state?.rev) ? state.rev : 0;
    for (const s of SEATS) table.seats[s] = typeof state?.seats?.[s] === 'string' ? state.seats[s] : null;
    const g = gameOf(table);
    for (const m of Array.isArray(state?.moves) ? state.moves.slice(0, MAX_PLIES) : []) if (!play(g, m)) break;
    return table;
  }

  // ================================================================ 3. the table in the study
  const ROOM = '日记室';
  const CX = -6.5, CZ = 2.5;                                 // area-local centre of the table
  const FOOT = Object.freeze({                               // [x0, x1, z0, z1], as in indoor-villa.js LAYOUT
    chessTable: Object.freeze([-7.25, -5.75, 1.75, 3.25]),
    chessSeatA: Object.freeze([-6.86, -6.14, 3.34, 4.06]),
    chessSeatB: Object.freeze([-6.86, -6.14, .94, 1.66]),
  });
  const PLACE = Object.freeze({
    'chess-a': Object.freeze({ x: CX, y: .56, z: CZ + 1.2, face: Math.PI }),
    'chess-b': Object.freeze({ x: CX, y: .56, z: CZ - 1.2, face: 0 }),
  });
  const TOP = .915, FIELD = 1.3, XQ = .128, GO = .084;       // playing surface, its side, the two grids
  const MAN_R = .054, MAN_H = .034, STONE_R = .038, STONE_H = .017;
  const FOV = .98, PITCH = -.49, EASE = .5, NEAR = .2, LOOK = .0032;
  const LABELS = Object.freeze({ 1: '帥仕相傌俥炮兵', '-1': '將士象馬車砲卒' });
  const NAMES = { xiangqi: { 1: '红方', '-1': '黑方' }, gomoku: { 1: '黑方', '-1': '白方' } };

  const spot = (type, i) => (type === 'xiangqi'
    ? { x: CX + (i % 9 - 4) * XQ, z: CZ + (Math.floor(i / 9) - 4.5) * XQ }
    : { x: CX + (i % SIZE - 7) * GO, z: CZ + (Math.floor(i / SIZE) - 7) * GO });
  function cellAt(type, x, z) {
    const step = type === 'xiangqi' ? XQ : GO, wide = type === 'xiangqi' ? 9 : SIZE, tall = type === 'xiangqi' ? 10 : SIZE;
    const u = (x - CX) / step + (wide - 1) / 2, v = (z - CZ) / step + (tall - 1) / 2, c = Math.round(u), r = Math.round(v);
    return c < 0 || c >= wide || r < 0 || r >= tall || Math.hypot(u - c, v - r) > .5 ? null : r * wide + c + 0;   // + 0: never -0
  }

  // ---------------------------------------------------------------- state
  let table = createTable(), linked = false;                 // linked: the relay holds the table
  let opened = false, seat = null, ai = false, events = null, bar = null, controls = {};
  let picked = -1, targets = [], note = '', noteUntil = 0, armed = 0;
  let amount = 0, pose = null, yaw = 0, pitch = 0, easing = false, pointer = null, press = null, hover = -1;
  let anim = null, dirty = true, stamp = 0, thinking = false, wish = null, satAt = 0;

  const net = () => (typeof houseNet !== 'undefined' ? houseNet : null);
  const me = () => (linked && net()?.selfId?.()) || 'me';
  const game = () => gameOf(table);
  const isOpen = () => opened;
  const here = () => typeof scene !== 'undefined' && scene === ROOM;
  const otherSeat = s => SEATS.find(x => x !== s);
  const friend = () => { const id = seat && table.seats[otherSeat(seat)]; return id && id !== me() ? id : null; };
  const myTurn = () => opened && !!seat && !game().over && (game().turn === sideOf(seat) || !friend() && !ai);
  const say = text => { if (typeof indoorToast === 'function') indoorToast(text); };

  // Everything that changes the table passes here: it finds out what happened, then shows and sounds it.
  const before = () => ({ mode: table.mode, moves: game().moves.slice(), taken: game().taken.slice() });
  function react(was, silent = false) {
    const g = game(), n = g.moves.length, m = was.moves.length, heard = !silent && here();
    const grew = was.mode === table.mode && n === m + 1 && was.moves.every((x, i) => x === g.moves[i]);
    const shrank = was.mode === table.mode && n < m && g.moves.every((x, i) => x === was.moves[i]);
    if (friend() && ai) { ai = thinking = false; stamp++; }  // a friend sat down: the AI steps aside
    if (!grew && !shrank && n === m && was.mode === table.mode && was.moves.every((x, i) => x === g.moves[i])) {
      refresh();                                             // only the seats changed
      return maybeThink();
    }
    stamp++;
    thinking = false;
    dirty = true;
    drop();
    anim = null;
    const calm = typeof cameraRig !== 'undefined' && cameraRig.reducedMotion;
    if (grew) {
      const last = g.moves[n - 1];
      if (table.mode === 'xiangqi') {
        const to = last % 90, from = (last - to) / 90, far = Math.hypot(Math.floor(from / 9) - Math.floor(to / 9), from % 9 - to % 9);
        anim = { from, to, prey: g.taken[n - 1], start: now(), dur: calm ? 1 : 240 + 22 * far };
      } else anim = { from: -1, to: last, prey: 0, start: now(), dur: calm ? 1 : 150 };
      if (heard) {
        const wait = anim.dur / 1000 * .92;
        if (table.mode === 'gomoku') sound.stone(wait); else if (anim.prey) sound.capture(wait); else sound.wood(wait);
        if (g.over && g.winner) sound.victory(wait + .22); else if (g.check) sound.check(wait + .12);
      }
    } else if (shrank && n) {
      if (table.mode === 'xiangqi') {
        const back = was.moves[n], to = back % 90;
        anim = { from: to, to: (back - to) / 90, prey: 0, start: now(), dur: calm ? 1 : 260 };
      }
      if (heard) sound.tap(.05);
    } else if (heard) sound.shuffle();
    refresh();
    maybeThink();
  }

  // A deed of the player here: done on the spot, then told to the relay, whose answer always wins.
  function request(action) {
    const was = before(), back = linked ? snapshot(table) : null, answer = act(table, me(), action);
    if (!answer.ok) return false;
    if (linked && !net()?.sendChessAction?.(action)) {       // not sent: as if it never happened, the other board included
      const kept = table.games;
      table = restore(back);
      for (const name of GAMES) if (name !== back.mode) table.games[name] = kept[name];
      refresh();
      return false;
    }
    react(was);
    return true;
  }
  // The relay's table: at joining, and after every change by anyone.
  function applyRemote(state) {
    if (!state || typeof state !== 'object') return goOffline();
    const first = !linked, was = before();
    linked = true;
    const g = game(), moves = Array.isArray(state.moves) ? state.moves : [];
    const follows = !first && state.mode === table.mode && moves.length >= g.moves.length && moves.length <= g.moves.length + 1 &&
      g.moves.every((x, i) => x === moves[i]) && (moves.length === g.moves.length || play(g, moves[moves.length - 1]));
    if (follows) {
      for (const s of SEATS) table.seats[s] = typeof state.seats?.[s] === 'string' ? state.seats[s] : null;
      table.rev = state.rev;
    } else {
      const kept = table.games;
      table = restore(state);
      for (const name of GAMES) if (name !== table.mode && !first) table.games[name] = kept[name];
    }
    if (opened && table.seats[seat] && table.seats[seat] !== me()) {
      close();
      say('这个座位已经有朋友了');
    }
    react(was, first);
  }
  // Back to a table of one's own, the board as it stands.
  function goOffline() {
    if (!linked) return;
    linked = false;
    for (const s of SEATS) table.seats[s] = null;
    if (opened) table.seats[seat] = 'me';
    refresh();
    maybeThink();
  }

  // ---------------------------------------------------------------- the AI's turn
  function maybeThink() {
    if (!opened || !ai || thinking || friend() || game().over || game().turn === sideOf(seat)) return;
    const mine = ++stamp, valid = () => mine === stamp && opened && ai && !friend();
    thinking = true;
    refresh();
    setTimeout(() => {
      if (!valid()) { if (mine === stamp) thinking = false; return; }
      const type = table.mode, thought = think(game(), { depth: 3, budget: 1500 });
      const slice = () => {
        if (!valid()) { if (mine === stamp) thinking = false; return; }
        const until = now() + 5;
        let step;
        do step = thought.next(); while (!step.done && now() < until);
        if (!step.done) return void setTimeout(slice, 4);
        thinking = false;
        // A move the relay's rate limit held back is tried again.
        if (Number.isInteger(step.value) && !request({ op: 'move', game: type, ...decode(type, step.value) })) setTimeout(maybeThink, 600);
      };
      slice();
    }, 250);
  }

  // ---------------------------------------------------------------- playing by hand
  function drop() { picked = -1; targets = []; }
  function hint(text) { note = text; noteUntil = now() + 1600; refresh(); setTimeout(refresh, 1700); }
  function clickCell(i) {
    if (i === null || i < 0) { drop(); return refresh(); }
    const g = game();
    if (g.over) return hint('这局结束了 · 可以新开一局');
    if (!myTurn()) return hint(thinking ? 'AI 正在想' : '还没轮到你');
    if (table.mode === 'gomoku') {
      if (g.board[i]) return;
      return void request({ op: 'move', game: 'gomoku', ...decode('gomoku', i) });
    }
    if (picked >= 0 && targets.includes(i)) {
      return void request({ op: 'move', game: 'xiangqi', ...decode('xiangqi', picked * 90 + i) });
    }
    if (g.board[i] * g.turn > 0 && i !== picked) {
      picked = i;
      targets = g.legal.filter(m => Math.floor(m / 90) === i).map(m => m % 90);
      if (here()) sound.tap(0);
      return refresh();
    }
    if (picked >= 0 && i !== picked && pseudoMoves(g.board, g.turn).includes(picked * 90 + i)) hint('不能送将');
    drop();
    refresh();
  }

  // ---------------------------------------------------------------- camera
  function lookAt(eye, target) {
    let fx = target.x - eye.x, fy = target.y - eye.y, fz = target.z - eye.z;
    const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
    let rx = -fz, rz = fx;
    const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
    const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
    return new Float32Array([rx, ux, -fx, 0, 0, uy, -fy, 0, rz, uz, -fz, 0,
      -(rx * eye.x + rz * eye.z), -(ux * eye.x + uy * eye.y + uz * eye.z), fx * eye.x + fy * eye.y + fz * eye.z, 1]);
  }
  // The seated eye: over the near edge of the board, the friend's face still in the upper part of the view.
  // Narrow windows move back along the same line until the whole board fits.
  function seatPose(which, aspect, turn = 0, tilt = 0) {
    const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1, z = which === 'chess-b' ? -1 : 1;
    const depth = .76 * Math.cos(PITCH) - .98 * Math.sin(PITCH);
    const pull = Math.min(1.45, Math.max(0, .72 / (Math.tan(FOV / 2) * a) - depth));
    const eye = { x: CX, y: 1.9 - Math.sin(PITCH) * pull, z: CZ + z * (1.4 + Math.cos(PITCH) * pull) };
    const face = PLACE[which === 'chess-b' ? 'chess-b' : 'chess-a'].face - turn, p = PITCH + tilt;
    const dir = { x: Math.sin(face) * Math.cos(p), y: Math.sin(p), z: Math.cos(face) * Math.cos(p) };
    return { eye, target: { x: eye.x + dir.x * 2, y: eye.y + dir.y * 2, z: eye.z + dir.z * 2 }, fov: FOV, aspect: a };
  }
  // Ray through a point of the window (-1..1 both ways), from the camera on screen.
  function rayAt(x, y, from) {
    const f = { x: from.target.x - from.eye.x, y: from.target.y - from.eye.y, z: from.target.z - from.eye.z };
    const l = Math.hypot(f.x, f.y, f.z);
    f.x /= l; f.y /= l; f.z /= l;
    const rl = Math.hypot(f.x, f.z) || 1, rx = -f.z / rl, rz = f.x / rl;
    const u = { x: -rz * f.y, y: rz * f.x - rx * f.z, z: rx * f.y };
    const k = Math.tan(from.fov / 2), sx = x * k * from.aspect, sy = y * k;
    return { origin: from.eye, direction: { x: f.x + rx * sx + u.x * sy, y: f.y + u.y * sy, z: f.z + rz * sx + u.z * sy } };
  }
  function cellUnder(x, y, from = pose) {
    if (!from) return null;
    const { origin, direction } = rayAt(x, y, from);
    const t = (TOP + (table.mode === 'xiangqi' ? MAN_H * .8 : .004) - origin.y) / direction.y;
    return t > 0 && t < 12 ? cellAt(table.mode, origin.x + direction.x * t, origin.z + direction.z * t) : null;
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function turnHead(dx, dy) {
    easing = false;
    yaw = clamp(yaw + dx * LOOK, -2.3, 2.3);
    pitch = clamp(pitch - dy * LOOK, -.85, 1.1);
  }
  // Mouse-look while the pointer is locked (home.js hands it over).
  function look(dx, dy) {
    if (!opened || typeof desk !== 'undefined' && desk.open || typeof window !== 'undefined' && window.houseImmersion?.hubOpen) return false;
    turnHead(dx, dy);
    return true;
  }
  const recenter = () => { easing = true; };
  const mouseLocked = () => typeof document !== 'undefined' && !!document.body?.classList?.contains('mouse-locked');
  function clickCenter() {
    if (opened && amount > .6) clickCell(cellUnder(0, 0));
  }

  // Called once a frame by room.js: glides the house camera into the seat and back.
  function dockCamera(cam, aspect, dt = 1 / 60) {
    if (!here()) { if (opened) close(); amount = 0; pose = wish = null; return cam; }
    const step = Math.max(0, Number.isFinite(dt) ? dt : 0);
    arrive();
    if (opened && linked && table.seats[seat] !== me() && now() - satAt > 1200) {   // the relay has not seated us yet
      satAt = now();
      request({ op: 'sit', seat });
    }
    if (!cam || !cam.view || !cam.eyeLocal) return cam;
    const calm = typeof cameraRig !== 'undefined' && cameraRig.reducedMotion;
    amount = clamp(amount + (opened ? 1 : -1) * (calm ? 1 : step / EASE), 0, 1);
    if (amount === 0 || !seat) { pose = null; return cam; }
    if (easing) {
      const k = calm ? 0 : Math.exp(-step * 9);
      yaw *= k; pitch *= k;
      if (Math.abs(yaw) + Math.abs(pitch) < .002) { yaw = pitch = 0; easing = false; }
    }
    const k = amount * amount * (3 - 2 * amount), to = seatPose(seat, aspect, yaw, pitch), mix = (a, b) => a + (b - a) * k;
    const from = cam.eyeLocal, v = cam.view;
    const eye = { x: mix(from.x, to.eye.x), y: mix(from.y, to.eye.y), z: mix(from.z, to.eye.z) };
    const target = { x: mix(from.x - v[2] * 2, to.target.x), y: mix(from.y - v[6] * 2, to.target.y), z: mix(from.z - v[10] * 2, to.target.z) };
    const fov = mix(cam.fov || FOV, FOV);
    pose = { eye, target, fov, aspect: to.aspect };
    const aim = mouseLocked() ? { x: 0, y: 0 } : press?.dragged ? null : pointer;
    const at = opened && amount > .6 && aim ? cellUnder(aim.x, aim.y) : null;
    hover = at !== null && myTurn() && (table.mode === 'gomoku' ? !game().board[at] : targets.includes(at) || game().board[at] * game().turn > 0) ? at : -1;
    const view = lookAt(eye, target), proj = perspective(fov, to.aspect, NEAR, 120);
    const cameraRotation = new Float32Array([view[0], view[4], view[8], view[1], view[5], view[9], view[2], view[6], view[10]]);
    return Object.assign({}, cam, { view, proj, viewProj: mul(proj, view), fov, tanHalfFov: Math.tan(fov / 2),
      aspect: to.aspect, cameraRotation, eyeLocal: eye, eyeWorld: eye, target });
  }

  // ---------------------------------------------------------------- sitting down
  const gap = ([x0, x1, z0, z1], x, z) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
  const free = s => !table.seats[s] || table.seats[s] === me();
  // The seat within reach of someone standing here, the closer free one first; null when none is.
  function nearSeat(x, z) {
    if (opened || !Number.isFinite(x) || !Number.isFinite(z)) return null;
    const a = gap(FOOT.chessSeatA, x, z), b = gap(FOOT.chessSeatB, x, z);
    if (Math.min(a, b) > 1 && gap(FOOT.chessTable, x, z) > .8) return null;
    return (a <= b ? SEATS : [...SEATS].reverse()).find(free) || null;
  }
  // A click on the table or a seat from anywhere in the room: sit when in reach, else walk over and sit.
  function approach(point) {
    if (opened || !here() || typeof kid === 'undefined') return;
    let want = point && Math.abs(point.z - CZ) > .4 ? (point.z > CZ ? 'chess-a' : 'chess-b') : kid.z >= CZ ? 'chess-a' : 'chess-b';
    if (!free(want)) want = otherSeat(want);
    if (!free(want)) return say('两个座位都有人了，在旁边看棋吧');
    if (nearSeat(kid.x, kid.z)) return void open(want);
    const to = { x: CX + (kid.x >= CX ? 1.05 : -1.05), y: 0, z: PLACE[want].z };
    destination = to;
    wish = { seat: want, to };
  }
  function arrive() {
    if (!wish) return;
    if (typeof destination !== 'undefined' && destination === wish.to) return;
    const { seat: want, to } = wish;
    wish = null;
    if (!opened && Math.hypot(kid.x - to.x, kid.z - to.z) < .6 && free(want)) open(want);   // got there, did not turn away
  }

  function open(which) {
    if (opened || !here()) return false;
    const want = SEATS.includes(which) ? which : SEATS.find(free);
    if (!want || !free(want)) { say('这个座位已经有朋友了'); return false; }
    if (typeof desk !== 'undefined' && desk.open) desk.close();
    if (typeof clearKeys === 'function') clearKeys();
    if (typeof destination !== 'undefined') destination = null;
    wish = press = pointer = null;
    opened = true;
    seat = want;
    yaw = pitch = 0;
    easing = false;
    hover = -1;
    satAt = now();
    drop();
    events = new AbortController();
    const surface = typeof canvas !== 'undefined' ? canvas : null;
    const on = (target, name, fn, capture = false) => target?.addEventListener(name, fn, { signal: events.signal, capture });
    on(window, 'keydown', onKey, true);
    on(window, 'pagehide', close);
    on(window, 'blur', () => { press = null; });
    on(surface, 'pointerdown', onDown);
    on(surface, 'pointermove', onMove);
    on(surface, 'pointerup', onUp);
    on(surface, 'pointercancel', () => { press = null; });
    on(surface, 'pointerleave', () => { if (!press) pointer = null; });
    build();
    document.body.classList?.add('chess-docked');
    sound.wake();
    request({ op: 'sit', seat });
    refresh();
    maybeThink();
    return true;
  }
  function close() {
    if (!opened) return false;
    if (table.seats[seat] === me()) request({ op: 'stand' });
    if (!linked) table.seats[seat] = null;
    opened = false;                                          // seat stays: the camera still glides out of it
    stamp++;
    thinking = false;
    drop();
    hover = -1;
    press = pointer = null;
    events?.abort();
    events = null;
    bar?.remove?.();
    bar = null;
    controls = {};
    document.body.classList?.remove('chess-docked');
    return true;
  }
  function handleEscape() {
    return close();
  }

  // ---------------------------------------------------------------- pointer and keys
  function ndc(e) {
    const b = canvas.getBoundingClientRect();
    return b.width > 0 && b.height > 0 ? { x: 2 * (e.clientX - b.left) / b.width - 1, y: 1 - 2 * (e.clientY - b.top) / b.height } : null;
  }
  function onDown(e) {
    // With the mouse locked home.js answers the click through clickCenter().
    if (!opened || e.button !== 0 || press || e.pointerType === 'mouse' && mouseLocked()) return;
    e.preventDefault?.();
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, slop: e.pointerType === 'touch' ? 12 : 6, dragged: false };
    try { canvas.setPointerCapture(e.pointerId); } catch { /* a drag that leaves the window just ends */ }
  }
  function onMove(e) {
    if (e.pointerType !== 'touch') pointer = ndc(e);
    if (!press || press.id !== e.pointerId) return;
    if (!press.dragged && Math.hypot(e.clientX - press.x, e.clientY - press.y) > press.slop) {
      press.dragged = true;
      press.lastX = e.clientX; press.lastY = e.clientY;
    }
    if (!press.dragged) return;
    turnHead(e.clientX - press.lastX, e.clientY - press.lastY);
    press.lastX = e.clientX; press.lastY = e.clientY;
  }
  function onUp(e) {
    if (!press || press.id !== e.pointerId) return;
    const tap = !press.dragged, at = ndc(e);
    press = null;
    if (tap && at && amount > .6) clickCell(cellUnder(at.x, at.y));
  }
  const typing = target => !!target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || '') || !!target.isContentEditable);
  const KEYS = {
    KeyX: recenter, KeyU: () => undo(), KeyN: () => renew(), KeyB: () => toggleAI(),
    Digit1: () => setMode('xiangqi'), Digit2: () => setMode('gomoku'),
    KeyY: () => net()?.quickChat?.(), KeyO: () => net()?.togglePanel?.(),
  };
  function onKey(e) {
    if (!opened || e.defaultPrevented || typeof desk !== 'undefined' && desk.open || window.houseImmersion?.hubOpen) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat || net()?.handleEscape?.()) return;
      return void handleEscape();
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || typing(e.target) || e.code === 'Tab') return;
    if ((e.code === 'Enter' || e.code === 'Space') && bar?.contains?.(e.target)) return e.stopImmediatePropagation();
    if (e.code === 'KeyT') return;                           // push to talk
    // Everything else belongs to the table: no walking, jumping, menus or camera keys.
    e.stopImmediatePropagation();
    if (e.code === 'Space' || String(e.code).startsWith('Arrow') || KEYS[e.code]) e.preventDefault();
    if (!e.repeat) KEYS[e.code]?.();
  }

  // ---------------------------------------------------------------- the bar
  function setMode(name) { if (table.mode !== name) request({ op: 'mode', game: name }); }
  function undo() {
    // Against the AI a step back is a whole round.
    const n = ai && !friend() && game().turn === sideOf(seat) && game().moves.length > 1 ? 2 : 1;
    if (!request({ op: 'undo', n })) hint('没有可以悔的棋');
  }
  function renew() {
    const g = game();
    if (g.moves.length > 2 && !g.over && now() > armed) {    // a game in progress asks once more
      armed = now() + 2600;
      refresh();
      return void setTimeout(refresh, 2700);
    }
    armed = 0;
    request({ op: 'reset' });
  }
  function toggleAI() {
    if (friend()) return hint('对面坐着朋友');
    ai = !ai;
    stamp++;
    thinking = false;
    drop();
    refresh();
    maybeThink();
  }
  function build() {
    bar = document.createElement('div');
    bar.id = 'chessBar';
    const button = (name, text, title, run) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = text;
      el.title = title;
      el.addEventListener('click', () => { el.blur?.(); run(); });
      bar.appendChild(el);
      controls[name] = el;
    };
    button('xiangqi', '中国象棋', '按 1', () => setMode('xiangqi'));
    button('gomoku', '五子棋', '按 2', () => setMode('gomoku'));
    const status = document.createElement('span');
    status.className = 'status';
    status.setAttribute?.('role', 'status');
    bar.appendChild(status);
    controls.status = status;
    button('undo', '悔棋', '按 U', undo);
    button('renew', '新开一局', '按 N', renew);
    button('ai', '🤖 人机', '按 B', toggleAI);
    button('center', 'X 回正视角', '按 X', recenter);
    button('leave', 'Esc 站起', '按 Esc', close);
    document.body.appendChild(bar);
  }
  function statusText() {
    if (note && now() < noteUntil) return note;
    const g = game(), who = NAMES[table.mode], other = friend();
    if (g.over) return g.winner ? `${who[g.winner]}胜 · ${g.reason}` : '和棋';
    const turn = g.check ? `将军！${who[g.turn]}应将` : `${who[g.turn]}走`;
    if (thinking) return turn + ' · AI 在想';
    if (other) return turn + (g.turn === sideOf(seat) ? ' · 轮到你' : ` · 等${net()?.peerName?.(other) || '朋友'}`);
    return ai ? turn + ' · 轮到你' : turn;
  }
  function refresh() {
    if (!bar || !opened) return;
    const set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
    for (const name of GAMES) {
      controls[name].classList?.toggle('on', table.mode === name);
      controls[name].setAttribute?.('aria-pressed', String(table.mode === name));
    }
    controls.ai.classList?.toggle('on', ai);
    controls.ai.setAttribute?.('aria-pressed', String(ai));
    controls.ai.disabled = !!friend();
    controls.undo.disabled = !game().moves.length;
    set(controls.renew, now() < armed ? '确定重开？' : '新开一局');
    set(controls.status, statusText());
    controls.status.classList?.toggle('alert', game().check || game().over);
  }

  // ---------------------------------------------------------------- sounds, all synthesised
  const sound = (() => {
    let ctx = null, out = null, hiss = null;
    function ready() {
      if (typeof window === 'undefined' || window.houseGameSound?.isOff?.()) return null;
      try {
        if (!ctx) {
          const Audio = window.AudioContext || window.webkitAudioContext;
          if (!Audio) return null;
          ctx = new Audio();
          out = ctx.createGain();
          out.gain.value = .55;
          out.connect(ctx.destination);
          hiss = ctx.createBuffer(1, Math.floor(ctx.sampleRate * .2), ctx.sampleRate);
          const data = hiss.getChannelData(0);
          for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        }
        if (ctx.state === 'suspended') ctx.resume()?.catch?.(() => {});
        return ctx;
      } catch { return null; }
    }
    // A gain that opens in `rise` seconds and dies away over `fall`.
    function envelope(at, level, rise, fall) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(.0001, at);
      g.gain.exponentialRampToValueAtTime(Math.max(.0002, level), at + rise);
      g.gain.exponentialRampToValueAtTime(.0001, at + rise + fall);
      g.connect(out);
      return g;
    }
    function click(at, freq, q, level, fall) {               // filtered noise: the contact itself
      const src = ctx.createBufferSource(), band = ctx.createBiquadFilter();
      src.buffer = hiss;
      band.type = 'bandpass'; band.frequency.value = freq; band.Q.value = q;
      src.connect(band);
      band.connect(envelope(at, level, .0008, fall));
      src.start(at, Math.random() * .08);
      src.stop(at + fall + .03);
    }
    function tone(at, freq, level, fall, type = 'sine', rise = .001) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, at);
      osc.connect(envelope(at, level, rise, fall));
      osc.start(at);
      osc.stop(at + rise + fall + .03);
    }
    // Wood on a hollow wooden box: a crisp click, then the damped 260 / 580 Hz body.
    function knock(at, power, pitch, bright = 1) {
      click(at, 2300 * bright, .9, .55 * power * bright, .014);
      click(at, 260 * pitch, 9, 1.5 * power, .1);
      click(at, 580 * pitch, 8, .9 * power, .06);
      tone(at, 260 * pitch, .34 * power, .13);
      tone(at, 580 * pitch, .17 * power, .07);
    }
    // One plucked string (guzheng) with a trace of bronze.
    function pluck(at, freq, level, fall) {
      [[1, 1, 1], [2.001, .42, .7], [3.004, .22, .5], [4.01, .1, .35], [5.43, .05, .5]]
        .forEach(([ratio, part, life]) => tone(at, freq * ratio, level * part, fall * life, 'sine', .003));
      click(at, freq * 4, 2, level * .25, .012);
    }
    const near = spread => 1 + (Math.random() - .5) * spread;
    const run = (wait, fn) => {
      if (!ready()) return;
      try { fn(ctx.currentTime + .004 + Math.max(0, wait)); } catch { /* a silent move is still a move */ }
    };
    return {
      wake: () => { ready(); },
      tap: wait => run(wait, t => knock(t, .2 * near(.2), 1.45 * near(.06), .8)),
      wood: wait => run(wait, t => knock(t, .72 * near(.24), near(.1))),
      capture: wait => run(wait, t => {
        knock(t, .8, 1.16 * near(.08), 1.35);
        knock(t + .062 * near(.2), 1.05, .88 * near(.06), 1.15);
      }),
      stone: wait => run(wait, t => {
        const p = near(.12), v = near(.24);
        click(t, 2500 * p, 2.4, .7 * v, .012);
        tone(t, 1430 * p, .16 * v, .03);
        tone(t, 2590 * p, .09 * v, .018);
        tone(t, 205 * p, .36 * v, .07);
        click(t, 420 * p, 5, .5 * v, .045);
      }),
      check: wait => run(wait, t => {
        pluck(t, 293.66, .3, 1.5);
        pluck(t + .11, 440, .26, 1.7);
        tone(t, 146.83, .16, 1.9, 'sine', .01);
      }),
      victory: wait => run(wait, t => {
        [261.63, 293.66, 329.63, 392, 440, 523.25, 659.25].forEach((f, i) => pluck(t + i * .105, f, .22, i > 4 ? 1.9 : .9));
        for (const f of [261.63, 392, 523.25]) pluck(t + .9, f, .16, 2.4);
      }),
      shuffle: () => run(0, t => { for (let i = 0; i < 5; i++) knock(t + i * .045 * near(.5), .3 * near(.5), near(.35), .9); }),
    };
  })();

  // ---------------------------------------------------------------- textures
  const KAI = '"Kaiti SC", "STKaiti", "KaiTi", "Songti SC", "SimSun", serif';
  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = s + 0x6D2B79F5 >>> 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function grain(g, w, h, base, dark, light, seed, lines = 150) {
    const rand = rng(seed);
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 9; i++) {                            // broad heartwood bands
      const x = rand() * w, wide = (.05 + rand() * .12) * w, band = g.createLinearGradient(x - wide, 0, x + wide, 0);
      band.addColorStop(0, 'rgba(0,0,0,0)');
      band.addColorStop(.5, rand() < .5 ? dark : light);
      band.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = .16;
      g.fillStyle = band; g.fillRect(x - wide, 0, wide * 2, h);
    }
    for (let i = 0; i < lines; i++) {
      const x = rand() * w, sway = (.002 + rand() * .008) * w, phase = rand() * 7, turns = 1 + rand() * 2.2;
      g.globalAlpha = .05 + rand() * .15;
      g.strokeStyle = rand() < .68 ? dark : light;
      g.lineWidth = (.4 + rand() * 1.5) * w / 1024;
      g.beginPath();
      for (let k = 0; k <= 16; k++) {
        const y = k / 16 * h, px = x + Math.sin(phase + k / 16 * turns * 3) * sway;
        if (k) g.lineTo(px, y); else g.moveTo(px, y);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
  }
  function paintXiangqi(g, w, h) {
    grain(g, w, h, '#dcb179', '#8a5426', '#f4d7a4', 11);
    const at = v => w / 2 + v / FIELD * w, X = c => at((c - 4) * XQ), Y = r => at((r - 4.5) * XQ), ink = '#3c1f10', unit = w / 1024;
    const seg = (x0, y0, x1, y1) => { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
    g.strokeStyle = ink; g.lineCap = 'square'; g.lineJoin = 'miter';
    const edge = 15 * unit;
    g.lineWidth = 5.5 * unit;
    g.strokeRect(X(0) - edge, Y(0) - edge, X(8) - X(0) + edge * 2, Y(9) - Y(0) + edge * 2);
    g.lineWidth = 2.6 * unit;
    for (let r = 0; r < 10; r++) seg(X(0), Y(r), X(8), Y(r));
    for (let c = 0; c < 9; c++) {
      if (c === 0 || c === 8) seg(X(c), Y(0), X(c), Y(9));
      else { seg(X(c), Y(0), X(c), Y(4)); seg(X(c), Y(5), X(c), Y(9)); }
    }
    for (const r of [0, 7]) { seg(X(3), Y(r), X(5), Y(r + 2)); seg(X(5), Y(r), X(3), Y(r + 2)); }
    // Corner brackets where cannons and pawns stand.
    const marks = [];
    for (const r of [2, 7]) marks.push([r, 1], [r, 7]);
    for (const r of [3, 6]) for (let c = 0; c < 9; c += 2) marks.push([r, c]);
    const off = 8 * unit, arm = 17 * unit;
    for (const [r, c] of marks) for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      if (c === 0 && sx < 0 || c === 8 && sx > 0) continue;
      g.beginPath();
      g.moveTo(X(c) + sx * (off + arm), Y(r) + sy * off);
      g.lineTo(X(c) + sx * off, Y(r) + sy * off);
      g.lineTo(X(c) + sx * off, Y(r) + sy * (off + arm));
      g.stroke();
    }
    // Carved river names: a light lower lip under the ink.
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `700 ${Math.round(74 * unit)}px ${KAI}`;
    for (const [text, c] of [['楚', 1.35], ['河', 2.65], ['汉', 5.35], ['界', 6.65]]) {
      g.fillStyle = 'rgba(255,240,206,.75)'; g.fillText(text, X(c) + 2 * unit, Y(4.5) + 3 * unit);
      g.fillStyle = ink; g.fillText(text, X(c), Y(4.5));
    }
  }
  function paintGomoku(g, w, h) {
    grain(g, w, h, '#e0b56c', '#a2702f', '#f7dc9f', 29, 210);
    const X = c => w / 2 + (c - 7) * GO / FIELD * w, unit = w / 1024;
    g.strokeStyle = '#2e1b0d'; g.lineCap = 'square';
    for (let i = 0; i < SIZE; i++) {
      g.lineWidth = (i === 0 || i === SIZE - 1 ? 3.4 : 1.9) * unit;
      g.beginPath();
      g.moveTo(X(i), X(0)); g.lineTo(X(i), X(14));
      g.moveTo(X(0), X(i)); g.lineTo(X(14), X(i));
      g.stroke();
    }
    g.fillStyle = '#2e1b0d';
    for (const [r, c] of [[7, 7], [3, 3], [3, 11], [11, 3], [11, 11]]) {
      g.beginPath(); g.arc(X(c), X(r), 6.6 * unit, 0, Math.PI * 2); g.fill();
    }
  }
  // The top of one piece; the outer ring of the picture also colours its turned side.
  function paintMan(text, side, seed) {
    return (g, w, h) => {
      grain(g, w, h, '#c58a48', '#8a5426', '#e6b878', seed, 40);
      const c = w / 2, ink = side > 0 ? '#b3201a' : '#15110f';
      const disc = (r, fill) => { g.fillStyle = fill; g.beginPath(); g.arc(c, c, r * c, 0, Math.PI * 2); g.fill(); };
      const ring = (r, wide, stroke, dx = 0) => { g.strokeStyle = stroke; g.lineWidth = wide * c; g.beginPath(); g.arc(c + dx, c + dx, r * c, 0, Math.PI * 2); g.stroke(); };
      const face = g.createRadialGradient(c * .8, c * .75, c * .1, c, c, c * .9);
      face.addColorStop(0, '#f8ddae'); face.addColorStop(.8, '#ecc88f'); face.addColorStop(1, '#d9a664');
      disc(.88, face);
      ring(.88, .02, 'rgba(120,70,28,.6)');
      ring(.72, .045, 'rgba(255,246,222,.85)', w * .008);
      ring(.72, .04, ink);
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `700 ${Math.round(w * .5)}px ${KAI}`;
      g.fillStyle = 'rgba(255,246,222,.9)'; g.fillText(text, c + w * .009, c + w * .029);
      g.fillStyle = ink; g.fillText(text, c, c + w * .018);
      g.strokeStyle = ink; g.lineWidth = w * .006; g.strokeText(text, c, c + w * .018);
    };
  }
  const paintStone = black => (g, w, h) => {
    const lit = g.createRadialGradient(w * .36, h * .34, w * .02, w * .5, h * .5, w * .52);
    for (const [at, colour] of black ? [[0, '#8f99a3'], [.12, '#4c535b'], [.42, '#1f2226'], [1, '#08090b']]
      : [[0, '#ffffff'], [.3, '#fbfaf0'], [.75, '#eceee0'], [1, '#c3c9b6']]) lit.addColorStop(at, colour);
    g.fillStyle = lit; g.fillRect(0, 0, w, h);
  };
  function paintShade(g, w, h) {                             // multiplies the board: white leaves it alone
    const soft = g.createRadialGradient(w / 2, h / 2, w * .2, w / 2, h / 2, w * .5);
    soft.addColorStop(0, '#6b533c'); soft.addColorStop(.45, '#8f7759'); soft.addColorStop(1, '#ffffff');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    g.fillStyle = soft; g.fillRect(0, 0, w, h);
  }

  // ---------------------------------------------------------------- meshes
  // A turned solid as raw vertices (position, normal, uv). profile: [radius, height, picture radius], foot to crown.
  // The picture lies flat over the top, its top edge to the north.
  function lathe(profile, seg, round) {
    const out = [], n = profile.length;
    const slope = i => { const [r0, y0] = profile[i], [r1, y1] = profile[i + 1], l = Math.hypot(r1 - r0, y1 - y0) || 1; return [(y1 - y0) / l, (r0 - r1) / l]; };
    const blend = i => { const a = slope(Math.max(0, i - 1)), b = slope(Math.min(n - 2, i)), l = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1; return [(a[0] + b[0]) / l, (a[1] + b[1]) / l]; };
    const put = ([r, y, p], [nr, ny], a) => {
      const c = Math.cos(a), s = -Math.sin(a);
      out.push(r * c, y, r * s, nr * c, ny, nr * s, .5 + c * p / 2, .5 + s * p / 2);
    };
    for (let i = 0; i + 1 < n; i++) {
      const lo = profile[i], hi = profile[i + 1], nl = round ? blend(i) : slope(i), nh = round ? blend(i + 1) : slope(i);
      for (let k = 0; k < seg; k++) {
        const a = k / seg * Math.PI * 2, b = (k + 1) / seg * Math.PI * 2;
        put(lo, nl, a); put(lo, nl, b); put(hi, nh, b);
        if (hi[0] > 1e-6) { put(lo, nl, a); put(hi, nh, b); put(hi, nh, a); }
      }
    }
    return new Float32Array(out);
  }
  const manShape = () => lathe([[.9, 0, .99], [1, .2, .98], [1, .68, .96], [.93, .94, .92], [.89, 1, .89], [.85, .965, .86], [0, .965, 0]]
    .map(([r, y, p]) => [r * MAN_R, y * MAN_H, p]), 32, false);
  const stoneShape = () => lathe(Array.from({ length: 7 }, (_, i) => {
    const a = -.5 + i / 6 * (Math.PI / 2 + .5), r = i === 6 ? 0 : Math.cos(a);
    return [r * STONE_R, (Math.sin(a) * .7 + .34) * STONE_H, r * .98];
  }), 24, true);
  function upload(slot, data) {
    slot.buf ||= gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, slot.buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    glCache.mesh = null;
    slot.count = data.length / 8;
    return slot;
  }
  // The same shape at many places in one buffer.
  function scatter(slot, shape, places) {
    const data = new Float32Array(shape.length * places.length);
    places.forEach(([x, y, z], i) => {
      const o = i * shape.length;
      data.set(shape, o);
      for (let k = 0; k < shape.length; k += 8) { data[o + k] += x; data[o + k + 1] += y; data[o + k + 2] += z; }
    });
    return upload(slot, data);
  }
  const shadeShape = r => new Float32Array([[-1, 1], [1, 1], [1, -1], [-1, 1], [1, -1], [-1, -1]]
    .flatMap(([x, z]) => [x * r + r * .1, 0, z * r + r * .14, 0, 1, 0, .5 + x / 2, .5 + z / 2]));

  function furniture() {
    const F = houseIndoorFX, parts = [];
    const wood = '#5a3418', rose = '#5b2c18', dark = '#3b2011', brass = '#d8ab55';
    const add = (color, faces, glow = 0) => parts.push({ type: 'faces', faces, x: 0, y: 0, z: 0, w: 1, h: 1, d: 1, color, glow });
    const block = (color, x, y, z, w, h, d) => parts.push({ type: 'box', x: CX + x, y, z: CZ + z, w, h, d, color, glow: 0 });
    // Rug.
    add('#7a3038', F.cylinderFaces(CX, 0, CZ, 2.05, .012, 48));
    add(brass, F.ringFaces(CX, .012, CZ, 1.93, 1.88, .003, 48));
    // Table: top, recessed board bed, frame, apron, legs, stretchers.
    block(rose, 0, .865, 0, 1.5, .07, 1.5);
    block(dark, 0, .82, 0, 1.4, .025, 1.4);
    for (const s of [-1, 1]) {
      block(rose, 0, .92, s * .7, 1.5, .04, .1);
      block(rose, s * .7, .92, 0, .1, .04, 1.3);
      block(brass, 0, .9405, s * .656, 1.32, .003, .008);
      block(brass, s * .656, .9405, 0, .008, .003, 1.32);
      block(wood, 0, .755, s * .6, 1.16, .11, .035);
      block(wood, s * .6, .755, 0, .035, .11, 1.16);
      block(dark, 0, .7, s * .6, 1.16, .014, .045);
      block(dark, s * .6, .7, 0, .045, .014, 1.16);
      block(wood, 0, .15, s * .6, 1.16, .04, .04);
      block(wood, s * .6, .15, 0, .04, .04, 1.16);
      for (const t of [-1, 1]) {
        block(rose, s * .6, .42, t * .6, .085, .78, .085);
        block(brass, s * .6, .03, t * .6, .1, .06, .1);
        block(dark, s * .6 - s * .075, .675, t * .6, .07, .05, .03);                // ruyi brackets under the apron
        block(dark, s * .6, .675, t * .6 - t * .075, .03, .05, .07);
        // Satin-brass corner inlay: an L, a small key square and a rosette.
        block(brass, s * .665, .9408, t * .738, .15, .003, .01);
        block(brass, s * .738, .9408, t * .665, .01, .003, .15);
        block(brass, s * .69, .9408, t * .712, .06, .003, .006);
        block(brass, s * .712, .9408, t * .69, .006, .003, .06);
        add(brass, F.cylinderFaces(CX + s * .7, .94, CZ + t * .7, .013, .004, 12));
      }
    }
    // Two chairs with a low curved back.
    for (const [z, cushion] of [[1, '#8e3b34'], [-1, '#34465a']]) {
      const at = z * 1.2;
      block(rose, 0, .375, at, .64, .05, .6);
      add(cushion, F.cushionFaces(CX, .39, CZ + at, .56, .08, .52, 0, 20));
      block(brass, 0, .375, at - z * .302, .3, .012, .006);
      for (const x of [-.28, .28]) {
        block(wood, x, .175, at - z * .26, .05, .35, .05);
        block(wood, x, .5, at + z * .27, .05, 1, .05);
        block(wood, x, .14, at, .03, .03, .5);
        block(rose, x, .66, at + z * .1, .045, .035, .36);                          // arm
        block(wood, x, .525, at - z * .06, .03, .25, .03);
      }
      block(wood, 0, .14, at + z * .27, .52, .03, .03);
      block(rose, 0, 1.01, at + z * .275, .68, .07, .05);
      block(rose, 0, .74, at + z * .27, .16, .5, .02);
      add(brass, F.boxFaces(CX, .86, CZ + at + z * .257, .07, .07, .006, 0));
    }
    return createStaticBatch(parts);
  }

  let art = null;
  function makeArt() {
    const F = houseIndoorFX, man = manShape(), stone = stoneShape();
    return {
      base: furniture(), stone, manShade: shadeShape(MAN_R * 1.42), stoneShade: shadeShape(STONE_R * 1.42),
      manMesh: upload({}, man), stoneMesh: upload({}, stone),
      ring: mesh(F.ringFaces(0, 0, 0, 1, .87, 1, 40)), disc: mesh(F.cylinderFaces(0, 0, 0, 1, 1, 24)),
      shade: paint(64, 64, paintShade), boards: {}, faces: {}, stones: {},
      shadows: { count: 0 }, moving: { count: 0 }, black: { count: 0 }, white: { count: 0 },
    };
  }
  const boardTexture = type => art.boards[type] ||= paint(1536, 1536, type === 'xiangqi' ? paintXiangqi : paintGomoku);
  const manTexture = p => art.faces[p] ||= paint(256, 256, paintMan(LABELS[p > 0 ? 1 : -1][Math.abs(p) - 1], p, 40 + p));
  const stoneTexture = side => art.stones[side] ||= paint(128, 128, paintStone(side > 0));

  // ---------------------------------------------------------------- drawing
  // Shadows and resting stones are packed again only when the position changes.
  function pack() {
    const g = game(), xq = g.type === 'xiangqi', rest = [], stones = { 1: [], '-1': [] };
    g.board.forEach((p, i) => {
      if (!p || anim && i === anim.to) return;
      const { x, z } = spot(g.type, i);
      rest.push([x, TOP + .0015, z]);
      if (!xq) stones[p].push([x, TOP, z]);
    });
    scatter(art.shadows, xq ? art.manShade : art.stoneShade, rest);
    if (!xq) { scatter(art.black, art.stone, stones[1]); scatter(art.white, art.stone, stones[-1]); }
    dirty = false;
  }
  const flat = (x, y, z, r, h) => chain(translate(x, y, z), scale(r, h, r));

  function drawTable() {
    if (typeof gl === 'undefined' || !gl || typeof createStaticBatch !== 'function' || typeof houseIndoorFX === 'undefined' ||
        typeof paint !== 'function' || typeof glCache === 'undefined') return;
    art ||= makeArt();
    if (typeof structureLog !== 'undefined' && structureLog) return;
    const t = now(), g = game(), xq = g.type === 'xiangqi', last = g.moves[g.moves.length - 1];
    if (anim && t - anim.start >= anim.dur) { anim = null; dirty = true; }
    if (dirty) pack();
    drawBatch(art.base);
    // From black's chair the board and the characters read upright too (the grid is the same both ways).
    const flip = xq && seat === 'chess-b' && amount > 0 ? rotY(Math.PI) : null;
    const plainMat = typeof setIndoorMat === 'function';
    if (plainMat) setIndoorMat(0);
    const lay = translate(CX, TOP, CZ), down = chain(rotX(-Math.PI / 2), scale(FIELD, FIELD, 1));
    draw(QUAD, flip ? chain(lay, flip, down) : mul(lay, down), [1, 1, 1], boardTexture(g.type), 0);

    const move = anim ? clamp((t - anim.start) / anim.dur, 0, 1) : 1, glide = move * move * (3 - 2 * move);
    const pulse = .5 + .5 * Math.sin(t / 260);
    const man = (p, x, y, z, glow = 0) => draw(art.manMesh, flip ? mul(translate(x, y, z), flip) : translate(x, y, z), [1, 1, 1], manTexture(p), glow);
    if (xq) {
      g.board.forEach((p, i) => {
        if (!p || anim && i === anim.to) return;
        const { x, z } = spot('xiangqi', i), up = i === picked;
        man(p, x, TOP + (up ? .03 + .004 * pulse : 0), z, up ? .22 + .12 * pulse : i === hover ? .1 : 0);
      });
    } else {
      if (art.black.count) draw(art.black, translate(0, 0, 0), [1, 1, 1], stoneTexture(1), 0);
      if (art.white.count) draw(art.white, translate(0, 0, 0), [1, 1, 1], stoneTexture(-1), 0);
    }
    const shadow = (slot, model, alpha = 1) => {
      if (slot.count && typeof addLight === 'function') addLight(slot, model, [1, 1, 1], alpha, null, true, art.shade);
    };
    shadow(art.shadows, translate(0, 0, 0));
    if (anim) {
      const to = spot(g.type, anim.to), p = g.board[anim.to];
      if (xq) {
        const from = spot('xiangqi', anim.from), x = from.x + (to.x - from.x) * glide, z = from.z + (to.z - from.z) * glide;
        man(p, x, TOP + Math.sin(Math.PI * glide) * .05, z);
        if (anim.prey && move < .9) man(anim.prey, to.x, TOP - Math.max(0, glide - .5) * .07, to.z);
        shadow(art.moving.count ? art.moving : upload(art.moving, art.manShade), translate(x, TOP + .0018, z));
      } else {
        draw(art.stoneMesh, translate(to.x, TOP + (1 - glide) * .09, to.z), [1, 1, 1], stoneTexture(p), 0);
      }
    }

    // Markers: the last move, the legal targets, the hover ring, a king in check, the winning five.
    const gold = rgb('#f2c14e'), jade = rgb('#5fc98f'), red = rgb('#ff4a32');
    const hoop = (i, r, colour, glow, y = TOP + .001) => {
      const { x, z } = spot(g.type, i);
      draw(art.ring, flat(x, y, z, r, .003), colour, null, glow);
    };
    if (last !== undefined && !anim && !g.line) {
      if (xq) {
        const to = last % 90;
        hoop((last - to) / 90, .03, gold, .6);
        hoop(to, MAN_R * 1.17, gold, .8);
      } else hoop(last, STONE_R * .4, gold, .9, TOP + STONE_H * 1.03);
    }
    if (g.line && !anim) for (const i of g.line) {
      hoop(i, STONE_R * 1.12, gold, .65 + .35 * pulse);
      hoop(i, STONE_R * .42, gold, .65 + .35 * pulse, TOP + STONE_H * 1.03);
    }
    if (xq && g.check && !anim) hoop(g.board.indexOf(g.turn * KING), MAN_R * 1.24, red, .55 + .45 * pulse);
    if (picked >= 0) for (const i of targets) {
      if (g.board[i]) hoop(i, MAN_R * 1.2, jade, .85, TOP + .002);
      else { const { x, z } = spot('xiangqi', i); draw(art.disc, flat(x, TOP + .001, z, .015, .003), jade, null, .8); }
    }
    if (hover >= 0) hoop(hover, (xq ? MAN_R : STONE_R) * 1.12, rgb('#fff1c4'), 1, TOP + .0035);
    // A jade bead on the frame shows whose turn it is.
    for (const side of [1, -1]) {
      const on = !g.over && g.turn === side || g.over && g.winner === side;
      draw(art.disc, flat(CX, .94, CZ + side * .7, .014, .006), on ? jade : rgb('#4a3a2a'), null, on ? .9 : 0);
    }
    if (plainMat) setIndoorMat();
  }

  // Where a friend sits, for avatars.js.
  function seatCoords(peerId) {
    const s = linked ? seatOf(table, peerId) : null;
    return s ? PLACE[s] : null;
  }
  const state = () => ({ ...snapshot(table), linked, opened, seat, ai, thinking, picked, targets: targets.slice(), amount, yaw, pitch,
    over: game().over, winner: game().winner, reason: game().reason, check: game().check });

  return Object.freeze({
    ROOM, SEATS, GAMES, FOOT, PLACE,
    rules: Object.freeze({ create, setup, play, takeBack, isLegal, legalMoves, pseudoMoves, inCheck, fiveThrough, encode, decode, chooseMove, think }),
    createTable, act, snapshot, restore,
    isOpen, open, close, approach, nearSeat, handleEscape, look, clickCenter, clickCell, recenter, setMode, toggleAI,
    seatPose, cellUnder, cellAt, spot, dockCamera, draw: drawTable, applyRemote, goOffline, seatCoords, state,
  });
})();
if (typeof globalThis !== 'undefined') globalThis.houseChess = houseChess;
