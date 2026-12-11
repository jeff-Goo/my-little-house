import pygame
import random

pygame.init()

CELL = 20
COLS, ROWS = 30, 20
screen = pygame.display.set_mode((COLS * CELL, ROWS * CELL))
pygame.display.set_caption("Snake")
clock = pygame.time.Clock()
font = pygame.font.SysFont(None, 36)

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

while running:
    # 1. Events (keyboard, closing the window)
    for event in pygame.event.get():
        if event.type == pygame.QUIT:
            running = False
        elif event.type == pygame.KEYDOWN:
            if game_over and event.key == pygame.K_SPACE:
                snake, direction, next_dir, food, score = reset()
                game_over = False
            elif event.key == pygame.K_UP and direction != (0, 1):
                next_dir = (0, -1)
            elif event.key == pygame.K_DOWN and direction != (0, -1):
                next_dir = (0, 1)
            elif event.key == pygame.K_LEFT and direction != (1, 0):
                next_dir = (-1, 0)
            elif event.key == pygame.K_RIGHT and direction != (-1, 0):
                next_dir = (1, 0)

    # 2. Update the game state
    if not game_over:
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
    if game_over:
        msg = font.render("Game over! Press SPACE to restart", True, (255, 220, 80))
        screen.blit(msg, msg.get_rect(center=screen.get_rect().center))

    pygame.display.flip()
    clock.tick(8 + score // 3)             # speeds up as you score

pygame.quit()
