"""Headless tests for snake_ai: unit rules plus full simulated games."""
import random

from snake_ai import choose_direction, UP, DOWN, LEFT, RIGHT

COLS, ROWS = 30, 20


def new_food(snake, rng):
    while True:
        pos = (rng.randrange(COLS), rng.randrange(ROWS))
        if pos not in snake:
            return pos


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


def test_long_games():
    scores = []
    for seed in range(8):
        score, steps, end = simulate(seed, 4000)
        scores.append(score)
        assert score >= 40, f"seed {seed} scored only {score} ({end} at step {steps})"
        assert end != "self" or steps > 500
    print("scores per seed:", scores)
    return scores


if __name__ == "__main__":
    test_basic_moves()
    test_ignores_blocked_food()
    test_long_games()
    print("all tests passed")
