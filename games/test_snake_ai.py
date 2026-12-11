"""Headless tests for snake_ai: unit rules, space-safety, and full simulated games."""
import random

from snake_ai import choose_direction, UP, DOWN, LEFT, RIGHT

COLS, ROWS = 30, 20
DIRS = (UP, DOWN, LEFT, RIGHT)


def new_food(snake, rng):
    while True:
        pos = (rng.randrange(COLS), rng.randrange(ROWS))
        if pos not in snake:
            return pos


def free_components(snake):
    """Sizes of the connected regions of free cells, largest first."""
    free = {(x, y) for x in range(COLS) for y in range(ROWS)} - set(snake)
    sizes = []
    while free:
        start = free.pop()
        comp = {start}
        stack = [start]
        while stack:
            x, y = stack.pop()
            for dx, dy in DIRS:
                nxt = (x + dx, y + dy)
                if nxt in free:
                    free.remove(nxt)
                    comp.add(nxt)
                    stack.append(nxt)
        sizes.append(len(comp))
    return sorted(sizes, reverse=True)


def simulate(seed, steps):
    """Play exactly like snake.py's update loop, driven by choose_direction."""
    rng = random.Random(seed)
    snake = [(COLS // 2, ROWS // 2)]
    direction = (1, 0)
    food = new_food(snake, rng)
    score = 0
    for step in range(steps):
        d = choose_direction(snake, direction, food, COLS, ROWS)
        assert d != (-direction[0], -direction[1]), f"seed {seed}: U-turn at step {step}"
        direction = d
        head = (snake[0][0] + d[0], snake[0][1] + d[1])
        if not (0 <= head[0] < COLS and 0 <= head[1] < ROWS):
            return score, step, "wall"
        if head in snake:
            return score, step, "self"
        snake.insert(0, head)
        if head == food:
            score += 1
            food = new_food(snake, rng)
        else:
            snake.pop()
    return score, steps, "survived"


# Real positions from the old bot's play. In each one the old rules took a
# move that sliced a 74-76 cell region off the board; a legal move existed
# that kept the whole free area connected.
CAPTURED_BOARD_CUTS = [
    ((0, 1), (15, 19), [
        (26, 18), (26, 17), (26, 16), (26, 15), (26, 14), (26, 13), (26, 12),
        (26, 11), (26, 10), (26, 9), (26, 8), (25, 8), (24, 8), (24, 7), (24, 6),
        (24, 5), (24, 4), (24, 3), (24, 2), (24, 1), (24, 0)]),
    ((0, -1), (7, 9), [
        (9, 14), (9, 15), (9, 16), (9, 17), (9, 18), (9, 19), (10, 19), (10, 18),
        (11, 18), (12, 18), (13, 18), (14, 18), (15, 18), (16, 18), (17, 18),
        (18, 18), (19, 18), (20, 18), (21, 18), (22, 18), (23, 18), (24, 18),
        (25, 18), (25, 17), (25, 16), (25, 15), (25, 14), (25, 13), (25, 12),
        (24, 12), (23, 12), (22, 12), (21, 12), (20, 12), (19, 12), (18, 12),
        (17, 12), (16, 12), (15, 12), (14, 12), (13, 12), (12, 12), (11, 12),
        (10, 12), (9, 12), (8, 12), (7, 12), (6, 12), (5, 12), (4, 12), (3, 12)]),
    ((0, -1), (28, 2), [
        (11, 8), (11, 9), (11, 10), (11, 11), (11, 12), (11, 13), (11, 14),
        (11, 15), (11, 16), (11, 17), (11, 18), (11, 19), (12, 19), (13, 19),
        (14, 19), (15, 19), (15, 18), (15, 17), (15, 16), (16, 16), (17, 16),
        (18, 16), (19, 16), (19, 15), (19, 14), (19, 13), (19, 12), (19, 11),
        (19, 10), (19, 9), (19, 8), (19, 7), (19, 6), (19, 5), (18, 5), (17, 5),
        (16, 5), (15, 5), (14, 5), (13, 5), (12, 5), (11, 5), (10, 5), (9, 5),
        (9, 6), (10, 6), (11, 6), (12, 6), (13, 6), (14, 6), (15, 6), (16, 6)]),
]


def test_basic_moves():
    # Food straight ahead: keep going.
    assert choose_direction([(5, 5)], (1, 0), (15, 5), COLS, ROWS) == RIGHT
    # Food straight behind is illegal to chase through the body only if the
    # body is in the way; with a length-1 snake the bot must NOT reverse.
    assert choose_direction([(5, 5)], (1, 0), (0, 5), COLS, ROWS) != LEFT
    # Wall ahead, open space elsewhere: must not choose the wall.
    d = choose_direction([(COLS - 1, 5)], (1, 0), (COLS - 1, 8), COLS, ROWS)
    assert d != RIGHT and d != LEFT


def test_ignores_blocked_food():
    # Food unreachable behind the snake's own body: still returns a legal move.
    snake = [(5, 5), (4, 5), (4, 6), (5, 6)]  # head boxed in on three sides
    d = choose_direction(snake, (1, 0), (4, 5), COLS, ROWS)
    nxt = (5 + d[0], 5 + d[1])
    assert d != (-1, 0) and nxt not in snake


def test_refuses_to_cut_off_the_board():
    """A move must not seal off a big region just to save a step or two."""
    for i, (direction, food, snake) in enumerate(CAPTURED_BOARD_CUTS):
        d = choose_direction(snake, direction, food, COLS, ROWS)
        head = snake[0]
        nxt = (head[0] + d[0], head[1] + d[1])
        assert 0 <= nxt[0] < COLS and 0 <= nxt[1] < ROWS, f"case {i}: wall move"
        assert nxt not in snake, f"case {i}: self move"
        sizes = free_components(snake + [nxt])
        tail_region = sizes[1] if len(sizes) > 1 else 0
        assert tail_region < 20, (
            f"case {i}: move {d} cut off {tail_region} free cells ({sizes})")


def test_no_needless_space_cut_in_play():
    """While playing, never strand a large free area if a move exists that doesn't."""
    def stranded(snake, d):
        head = snake[0]
        nxt = (head[0] + d[0], head[1] + d[1])
        sizes = free_components(snake + [nxt])
        return sum(sizes[1:])

    for seed in range(4):
        rng = random.Random(seed)
        snake = [(COLS // 2, ROWS // 2)]
        direction = (1, 0)
        food = new_food(snake, rng)
        for step in range(1200):
            d = choose_direction(snake, direction, food, COLS, ROWS)
            body = set(snake)
            reverse = (-direction[0], -direction[1])
            legal = [x for x in DIRS if x != reverse
                     and 0 <= snake[0][0] + x[0] < COLS
                     and 0 <= snake[0][1] + x[1] < ROWS
                     and (snake[0][0] + x[0], snake[0][1] + x[1]) not in body]
            chosen_cut = stranded(snake, d)
            if chosen_cut >= 40:
                best = min(stranded(snake, x) for x in legal)
                assert best >= 40, (
                    f"seed {seed} step {step}: chose {d} stranding {chosen_cut} cells "
                    f"while another move stranded only {best}")
            direction = d
            head = (snake[0][0] + d[0], snake[0][1] + d[1])
            if not (0 <= head[0] < COLS and 0 <= head[1] < ROWS) or head in snake:
                break
            snake.insert(0, head)
            if head == food:
                food = new_food(snake, rng)
            else:
                snake.pop()


def test_long_games():
    scores = []
    for seed in range(8):
        score, steps, end = simulate(seed, 3000)
        scores.append(score)
        assert score >= 100, f"seed {seed} scored only {score} ({end} at step {steps})"
    print("scores per seed:", scores)
    return scores


if __name__ == "__main__":
    test_basic_moves()
    test_ignores_blocked_food()
    test_refuses_to_cut_off_the_board()
    test_no_needless_space_cut_in_play()
    test_long_games()
    print("all tests passed")
