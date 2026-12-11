import pygame
import random

from snake_ai import choose_direction

pygame.init()

CELL = 20
COLS, ROWS = 30, 20
screen = pygame.display.set_mode((COLS * CELL, ROWS * CELL))
pygame.display.set_caption("Snake")
clock = pygame.time.Clock()
font = pygame.font.SysFont(None, 36)
small_font = pygame.font.SysFont(None, 22)

def new_food(snake):
    while True:
        pos = (random.randrange(COLS), random.randrange(ROWS))
        if pos not in snake:
            return pos

def reset():
    snake = [(COLS // 2, ROWS // 2)]
    return snake, (1, 0), (1, 0), new_food(snake), 0

snake, direction, next_dir, food, score = reset()
game_over = False
running = True
claude_mode = False          # toggled with C: the snake plays itself
respawn_at = None            # ms timestamp for auto-restart in Claude mode

while running:
    # 1. Events (keyboard, closing the window)
    for event in pygame.event.get():
        if event.type == pygame.QUIT:
            running = False
        elif event.type == pygame.KEYDOWN:
            if event.key == pygame.K_c:
                claude_mode = not claude_mode
            elif game_over and event.key == pygame.K_SPACE:
                snake, direction, next_dir, food, score = reset()
                game_over = False
                respawn_at = None
            elif not claude_mode and event.key == pygame.K_UP and direction != (0, 1):
                next_dir = (0, -1)
            elif not claude_mode and event.key == pygame.K_DOWN and direction != (0, -1):
                next_dir = (0, 1)
            elif not claude_mode and event.key == pygame.K_LEFT and direction != (1, 0):
                next_dir = (-1, 0)
            elif not claude_mode and event.key == pygame.K_RIGHT and direction != (-1, 0):
                next_dir = (1, 0)

    # 2. Update the game state
    if game_over:
        # In Claude mode the snake gets up and tries again by itself.
        if claude_mode:
            if respawn_at is None:
                respawn_at = pygame.time.get_ticks() + 1200
            elif pygame.time.get_ticks() >= respawn_at:
                snake, direction, next_dir, food, score = reset()
                game_over = False
                respawn_at = None
    else:
        if claude_mode:
            next_dir = choose_direction(snake, direction, food, COLS, ROWS)
        direction = next_dir
        head = (snake[0][0] + direction[0], snake[0][1] + direction[1])
        hit_wall = not (0 <= head[0] < COLS and 0 <= head[1] < ROWS)
        if hit_wall or head in snake:
            game_over = True
        else:
            snake.insert(0, head)          # grow at the front
            if head == food:
                score += 1
                food = new_food(snake)
            else:
                snake.pop()                # remove the tail

    # 3. Draw everything
    screen.fill((25, 25, 35))
    pygame.draw.rect(screen, (230, 70, 70),
                     (food[0] * CELL, food[1] * CELL, CELL, CELL))
    for x, y in snake:
        pygame.draw.rect(screen, (80, 200, 120),
                         (x * CELL + 1, y * CELL + 1, CELL - 2, CELL - 2))
    screen.blit(font.render(f"Score: {score}", True, (255, 255, 255)), (10, 8))
    mode_text = "CLAUDE MODE: ON  (C)" if claude_mode else "C: Claude mode"
    mode_color = (217, 119, 87) if claude_mode else (120, 120, 140)
    label = small_font.render(mode_text, True, mode_color)
    screen.blit(label, (screen.get_width() - label.get_width() - 10, 14))
    if game_over:
        msg = font.render("Game over! Press SPACE to restart", True, (255, 220, 80))
        screen.blit(msg, msg.get_rect(center=screen.get_rect().center))

    pygame.display.flip()
    clock.tick(8 + score // 3)             # speeds up as you score

pygame.quit()
