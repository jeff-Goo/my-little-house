"""Bot brain for the Snake game's Claude mode.

Pure logic (no pygame) so it can be simulated and tested headlessly.

Strategy: breadth-first search for the shortest path to the food, but only
take a step if it leaves a free region big enough to hold the snake. If no
such move exists, fall back to the move that keeps the most open space.
"""
from collections import deque

UP, DOWN, LEFT, RIGHT = (0, -1), (0, 1), (-1, 0), (1, 0)
DIRS = (UP, DOWN, LEFT, RIGHT)


def _bfs(start, target, blocked, cols, rows):
    """Shortest distance from start to target over free cells, or None."""
    q = deque([(start, 0)])
    seen = {start}
    while q:
        (x, y), d = q.popleft()
        if (x, y) == target:
            return d
        for dx, dy in DIRS:
            nxt = (x + dx, y + dy)
            if (0 <= nxt[0] < cols and 0 <= nxt[1] < rows
                    and nxt not in blocked and nxt not in seen):
                seen.add(nxt)
                q.append((nxt, d + 1))
    return None


def _area(start, blocked, cols, rows):
    """Number of free cells reachable from start, excluding start itself."""
    q = deque([start])
    seen = {start}
    while q:
        x, y = q.popleft()
        for dx, dy in DIRS:
            nxt = (x + dx, y + dy)
            if (0 <= nxt[0] < cols and 0 <= nxt[1] < rows
                    and nxt not in blocked and nxt not in seen):
                seen.add(nxt)
                q.append(nxt)
    return len(seen) - 1


def choose_direction(snake, direction, food, cols, rows):
    """Pick the next move. Mirrors the game's rules exactly.

    The game ends when the head lands outside the board or on ANY part of
    the snake (including the tail, which hasn't moved yet at check time),
    so those cells are treated as blocked here too.
    """
    head = snake[0]
    body = set(snake)
    reverse = (-direction[0], -direction[1])

    moves = []
    for d in DIRS:
        if d == reverse:            # no U-turns, same as the arrow-key rule
            continue
        nxt = (head[0] + d[0], head[1] + d[1])
        if not (0 <= nxt[0] < cols and 0 <= nxt[1] < rows):
            continue
        if nxt in body:
            continue
        blocked = body | {nxt}      # snake after this move (tail still blocked)
        moves.append({
            "dir": d,
            "dist": _bfs(nxt, food, blocked, cols, rows),
            "room": _area(nxt, blocked, cols, rows),
        })

    if not moves:
        return direction            # stuck; the game will end this tick

    # Prefer steps that both reach the food and leave room to keep playing.
    safe = [m for m in moves if m["dist"] is not None and m["room"] >= len(snake)]
    if safe:
        safe.sort(key=lambda m: (m["dist"], -m["room"]))
        return safe[0]["dir"]

    # Otherwise just maximize surviving space, breaking ties toward food.
    moves.sort(key=lambda m: (-m["room"], m["dist"] if m["dist"] is not None else 10**9))
    return moves[0]["dir"]
