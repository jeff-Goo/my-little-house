// Claude mode: a JavaScript port of games/snake_ai.py. Same rules, same ranking.
'use strict';

const DIRS = [[0, -1], [0, 1], [-1, 0], [1, 0]];     // up, down, left, right
const SPLIT_PENALTY = 0.5, LOOKAHEAD = 30;

function chooseDirection(snake, direction, food, cols, rows) {
  // Cells are numbers (y * cols + x) so they can live in Sets.
  const id = ([x, y]) => y * cols + x;
  const add = (c, d) => [c[0] + d[0], c[1] + d[1]];
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  const inside = ([x, y]) => x >= 0 && x < cols && y >= 0 && y < rows;

  // Breadth-first search: shortest distance and first step from start to target.
  function bfs(start, target, blocked) {
    const queue = [[start, 0, null]], seen = new Set([id(start)]);
    for (let i = 0; i < queue.length; i++) {
      const [cell, dist, first] = queue[i];
      if (same(cell, target)) return { dist, first };
      for (const d of DIRS) {
        const next = add(cell, d);
        if (!inside(next) || blocked.has(id(next)) || seen.has(id(next))) continue;
        seen.add(id(next));
        queue.push([next, dist + 1, first || d]);
      }
    }
    return null;
  }

  // Size of the biggest free region the head can move into.
  function usableSpace(head, blocked) {
    const seen = new Set();
    let best = 0;
    for (const d of DIRS) {
      const start = add(head, d);
      if (!inside(start) || blocked.has(id(start)) || seen.has(id(start))) continue;
      const stack = [start];
      let size = 0;
      seen.add(id(start));
      while (stack.length) {
        const cell = stack.pop();
        size++;
        for (const e of DIRS) {
          const next = add(cell, e);
          if (inside(next) && !blocked.has(id(next)) && !seen.has(id(next))) {
            seen.add(id(next));
            stack.push(next);
          }
        }
      }
      best = Math.max(best, size);
    }
    return best;
  }

  // Replay the food path on a ghost snake: can it still reach its tail afterwards?
  function virtualOk(firstDir) {
    const ghost = snake.slice();
    const advance = d => {
      const head = add(ghost[0], d);
      ghost.unshift(head);
      if (!same(head, food)) ghost.pop();
    };
    advance(firstDir);
    let reached = false;
    for (let i = 0; i < LOOKAHEAD; i++) {
      if (same(ghost[0], food)) { reached = true; break; }
      const path = bfs(ghost[0], food, new Set(ghost.map(id)));
      if (!path || !path.first) return false;
      const head = add(ghost[0], path.first);
      if (ghost.some(c => same(c, head))) return false;
      advance(path.first);
    }
    if (!reached) return false;
    const tail = ghost[ghost.length - 1];
    const after = new Set(ghost.map(id));
    after.delete(id(tail));
    return same(tail, ghost[0]) || !!bfs(ghost[0], tail, after);
  }

  const body = new Set(snake.map(id));
  const tail = snake[snake.length - 1];
  const moves = [];
  for (const d of DIRS) {
    if (d[0] === -direction[0] && d[1] === -direction[1]) continue;     // no U-turns
    const next = add(snake[0], d);
    if (!inside(next) || body.has(id(next))) continue;
    const blocked = new Set(body).add(id(next));
    const usable = usableSpace(next, blocked);
    const after = new Set(blocked);
    after.delete(id(tail));
    const toFood = bfs(next, food, blocked), toTail = bfs(next, tail, after);
    moves.push({
      dir: d, next, usable, stranded: cols * rows - blocked.size - usable,
      dist: toFood ? toFood.dist : null, tail: toTail ? toTail.dist : null,
    });
  }
  if (!moves.length) return direction;

  const safe = moves.filter(m => m.dist !== null &&
    m.usable >= snake.length + (same(m.next, food) ? 1 : 0) && virtualOk(m.dir));
  if (safe.length) {
    const cost = m => m.dist + SPLIT_PENALTY * m.stranded;
    safe.sort((a, b) => cost(a) - cost(b) || a.stranded - b.stranded || b.usable - a.usable);
    return safe[0].dir;
  }
  // Nothing is provably safe: keep a reachable tail and the most room.
  moves.sort((a, b) => (a.tail === null) - (b.tail === null) || b.usable - a.usable ||
    (a.dist ?? 1e9) - (b.dist ?? 1e9));
  return moves[0].dir;
}

if (typeof module !== 'undefined') module.exports = { chooseDirection };
