"""Bot brain for the Snake game's Claude mode.

Pure logic (no pygame) so it can be simulated and tested headlessly.

Strategy, in three layers:

1. Space. After a move the snake's own body splits the free cells into
   regions, and the head can only stay in one of them. Everything else is
   *stranded*: the snake cannot use it again until its body moves out of the
   way, and if the food is over there it has lost access for good. So each
   move is scored on the largest region the head can actually remain in
   ("usable") and on the free area it would strand. A move that slices the
   board in half - the classic "went straight from top to bottom and cut its
   living room off" death - shows up immediately as a huge stranded area.
   Measuring this correctly matters: flooding from the new head cell alone
   counts BOTH sides when the head sits in the doorway between them, which is
   exactly the move that closes the door.

2. Reachability. Breadth-first search for the shortest path to the food.

3. Lookahead. The shortest path is replayed on a virtual snake. After it
   eats, its head must still be able to reach its own tail; otherwise the
   real snake would be tying a knot it cannot untie.

Moves are ranked by whether the food is reachable, whether the path keeps the
tail reachable, and whether enough room is left to hold the snake. Among those
that pass, the shortest route wins, with a penalty for stranded space so the
bot never trades a big chunk of the board for a single step. If nothing is
safe, it falls back to the move with the most room and a reachable tail - the
best survival move available.
"""
from collections import deque

UP, DOWN, LEFT, RIGHT = (0, -1), (0, 1), (-1, 0), (1, 0)
DIRS = (UP, DOWN, LEFT, RIGHT)

# One step of food distance is worth this many stranded cells.
_SPLIT_PENALTY = 0.5
# How many steps of the food path the virtual snake replays before giving up.
_LOOKAHEAD = 30


def _inside(cell, cols, rows):
    return 0 <= cell[0] < cols and 0 <= cell[1] < rows


def _bfs(start, target, blocked, cols, rows):
    """Shortest number of steps from start to target through free cells, or None."""
    queue = deque([(start, 0)])
    seen = {start}
    while queue:
        (x, y), dist = queue.popleft()
        if (x, y) == target:
            return dist
        for dx, dy in DIRS:
            nxt = (x + dx, y + dy)
            if _inside(nxt, cols, rows) and nxt not in blocked and nxt not in seen:
                seen.add(nxt)
                queue.append((nxt, dist + 1))
    return None


def _bfs_step(start, target, blocked, cols, rows):
    """First direction of a shortest free-cell path from start to target, or None."""
    if start == target:
        return None
    parent = {start: None}
    queue = deque([start])
    while queue:
        cell = queue.popleft()
        for d in DIRS:
            nxt = (cell[0] + d[0], cell[1] + d[1])
            if not _inside(nxt, cols, rows) or nxt in blocked or nxt in parent:
                continue
            parent[nxt] = cell
            if nxt == target:
                step = nxt
                while parent[step] != start:
                    step = parent[step]
                return (step[0] - start[0], step[1] - start[1])
            queue.append(nxt)
    return None


def _free_regions(blocked, cols, rows):
    """The connected regions of free cells, as a list of cell sets."""
    free = {(x, y) for x in range(cols) for y in range(rows)} - blocked
    regions = []
    while free:
        start = free.pop()
        region = {start}
        stack = [start]
        while stack:
            x, y = stack.pop()
            for dx, dy in DIRS:
                nxt = (x + dx, y + dy)
                if nxt in free:
                    free.remove(nxt)
                    region.add(nxt)
                    stack.append(nxt)
        regions.append(region)
    return regions


def _virtual_ok(snake, first_dir, food, cols, rows, limit=_LOOKAHEAD):
    """Replay the food path on a ghost snake; is its tail still reachable after eating?"""
    ghost = list(snake)
    head = (ghost[0][0] + first_dir[0], ghost[0][1] + first_dir[1])
    ghost.insert(0, head)
    if head != food:
        ghost.pop()
    for _ in range(limit):
        if ghost[0] == food:
            break
        step = _bfs_step(ghost[0], food, set(ghost), cols, rows)
        if step is None:
            return False
        head = (ghost[0][0] + step[0], ghost[0][1] + step[1])
        if head in ghost:                      # the greedy path collides
            return False
        ghost.insert(0, head)
        if head != food:
            ghost.pop()
    else:
        return False                           # food too far to verify the whole path
    tail = ghost[-1]
    after = set(ghost)
    after.discard(tail)
    return tail == ghost[0] or _bfs(ghost[0], tail, after, cols, rows) is not None


def _candidates(snake, direction, food, cols, rows):
    """Every legal move, with its space and reachability data."""
    head = snake[0]
    body = set(snake)
    tail = snake[-1]
    reverse = (-direction[0], -direction[1])
    total = cols * rows
    moves = []
    for d in DIRS:
        if d == reverse:                       # no U-turns, same as the arrow-key rule
            continue
        nxt = (head[0] + d[0], head[1] + d[1])
        if not _inside(nxt, cols, rows) or nxt in body:
            continue
        # The game checks `head in snake` before the tail moves, so the tail
        # cell is still blocked for this tick.
        blocked = body | {nxt}
        exits = {(nxt[0] + dx, nxt[1] + dy) for dx, dy in DIRS}
        adjacent = [len(region) for region in _free_regions(blocked, cols, rows)
                    if region & exits]
        usable = max(adjacent) if adjacent else 0
        free_total = total - len(blocked)
        after = set(blocked)
        after.discard(tail)                    # next tick the tail cell frees up
        moves.append({
            "dir": d,
            "nxt": nxt,
            "dist": _bfs(nxt, food, blocked, cols, rows),
            "usable": usable,
            "stranded": free_total - usable,
            "tail": _bfs(nxt, tail, after, cols, rows),
        })
    return moves


def choose_direction(snake, direction, food, cols, rows):
    """Pick the next move. Mirrors the game's rules exactly."""
    moves = _candidates(snake, direction, food, cols, rows)
    if not moves:
        return direction                       # boxed in; the game ends this tick

    length = len(snake)
    safe = []
    for m in moves:
        if m["dist"] is None:                  # food unreachable from here
            continue
        need = length + (1 if m["nxt"] == food else 0)
        if m["usable"] < need:                 # no room left to hold the snake
            continue
        if not _virtual_ok(snake, m["dir"], food, cols, rows):
            continue                           # path would tie the snake in a knot
        safe.append(m)

    if safe:
        safe.sort(key=lambda m: (m["dist"] + _SPLIT_PENALTY * m["stranded"],
                                 m["stranded"], -m["usable"]))
        return safe[0]["dir"]

    # Nothing is provably safe: keep the most room and a reachable tail.
    moves.sort(key=lambda m: (m["tail"] is None, -m["usable"],
                              m["dist"] if m["dist"] is not None else 10**9))
    return moves[0]["dir"]
