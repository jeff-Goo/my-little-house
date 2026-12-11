# Claude notes: day 1 (2026-12-11)

Read this first to continue the project. It records the state at the end of day 1.

## The project in one line
A browser "house": a 3D game room joined to a photo gallery. Plain HTML, CSS, JavaScript and
raw WebGL. No libraries, no server, no build step. It runs from `file://`.
Start it with `open arcade/index.html`.

## Working with this user
- Writes short messages in simple English and also reads Chinese. Explain in plain words.
- Asks "why" and wants to learn to do it themselves, so say how things work.
- Likes to be asked before a big design choice (they approved "one folder = one door").
- Said "How do u think?": give an opinion and a recommendation, then ask.
- Cares about not losing things: asked that a mistaken New start never removes the old world.
- At the end of a day, asks for these notes plus review PDFs in English and Chinese, and expects
  them to be brought up to date after later changes.

## State of the folder
- `/Users/gjeff/claude_test` is a git repo on `main`. **None of the room project is committed.**
- Not part of this project: the C object pool (`pool.c`, `pool.h`, `test_pool.c`, `Makefile`),
  `guess.c/` (empty folder), and the user's own files in `games/` (Python and C). Leave them alone.
- `Garbage Collector.html` is the user's own game. The only change made to it is one line in its
  keydown handler, so that Esc returns to the room:
  `if(k==='escape'&&parent!==window)parent.postMessage('arcade:exit','*');`

## Files
| Path | What it does |
|---|---|
| `arcade/index.html` | The page: canvas, prompt, game iframe, photo viewer, fade, buttons. Script order matters: games, room, heic, view, gallery, saves |
| `arcade/room.js` | Matrices, shaders, `box`/`draw`/`paint` helpers, game room, kid, keyboard, collision, camera, main loop |
| `arcade/games.js` | `GAMES` list: one entry = one arcade machine |
| `arcade/gallery.js` | Hallway doors, album rooms, adding/removing folders, IndexedDB, photo and video viewer. Starts the main loop (last line) |
| `arcade/heic.js` | Reads iPhone HEIC with WebCodecs (HEVC tiles, grid, rotation, EXIF) |
| `arcade/view.js` | V key: first/third person, first-person movement, camera, ceilings and front walls |
| `arcade/saves.js` | Saved worlds: start menu, autosave, game progress messages, backup file |
| `arcade/HOW_TO_ADD_A_GAME.md` | The user guide: keys, saved worlds, gallery, adding a game |
| `arcade/docs/` | PDFs: `GameRoom_Guide_*` (games only, older), `Day1_Review_*` (everything) |
| `mario/` | 3 levels (`game.js` rules, `main.js` drawing/input/saving), `?level=N`, hold R to rewind, N = start fresh |
| `snake/` | Web port of `games/snake.py` + `snake_ai.py`; C = Claude mode |
| `guess/` | Web port of `guess.py` |

## How it works (short)
- One WebGL program. Everything is a cube or a flat quad. Text and photos are textures.
- World: game room is `x` in [-HALF_W, WALL]; the photo side is `x > WALL`.
  Machines are drawn from `GAMES`. The kid is boxes.
- Album rooms reuse the same coordinates as the hallway. `place` = -1 hallway, else album index.
  `arrange()` builds the list of doors/pictures along the wall and loads only those textures.
  `go()` fades, arranges, and moves the kid.
- Albums are stored in IndexedDB `gameroom-photos` (version 2), store `albums`:
  `{name, story, photos:[{name, taken, video, blob, thumb}]}`. Originals are never changed.
- Folder rules: each first-level subfolder = one door; `story.txt` = story board.
  Adding a folder ADDS doors; the same name refreshes that door.
- Limits: 20 doors, 60 items per door, 12 per room page, 300 MB per video.
- A game runs in an iframe and leaves with `parent.postMessage('arcade:exit','*')`.
- Textures must come from data the page made or the user picked. A `file://` image path
  cannot be used as a WebGL texture; that is why photos are picked with a file input.

## Saved worlds
- localStorage `gameroom-saves`: `{version:1, worlds:[{id,name,created,played,room,games}]}`.
- User's rule: **choosing New start by mistake must never lose the old world.** New start adds a
  world; only Delete (with a confirm) removes one; file import only adds.
- Saved: kid position and room, Mario level/score/coins/lives (per machine, at level start),
  Snake best (not counting Claude mode). View choice and photos are shared by all worlds.
- Not per world: Garbage Collector's best score (its own `gc-best`), Guess It (nothing saved).
- Games talk to the room with `{arcade:'load'|'save', game, data}` messages.
- The menu opens on every load; the kid cannot move until a world is chosen. The Continue button
  has focus, so a stray Enter never starts over.
- A backup file holds worlds only, never photos.

## Decisions to keep
- No libraries and no server. The user can double-click and read all the code.
- Photos stay on this computer: nothing uploaded, no copies written into the project.
- Never delete doors or user data silently (a replaced door was reported as a bug).

## Bugs found by the user (fixed)
1. Mario jump too low for the blocks: jump speed raised to `-6.9 - |vx|*0.15`.
2. Choosing a new folder replaced all doors: folders now add.
3. HEIC and MOV not supported: added `heic.js` and video support.

## Not verified yet
- Real HEIC/MOV files from an iPhone (tested with files made on this Mac).
- Safari. Hand-playing in a real window, including the folder dialog and first-person feel.
- Mario sound.
- Very large collections (hundreds of photos, many big videos): save rewrites all albums
  each time, so this could become slow.
- The practice game in the guides was never added to `games.js` end to end.
- Saves: tested in headless Chrome only. Not tried: the real download of the backup file,
  and localStorage on `file://` in Safari.

## How testing was done
Headless Chrome driven over the DevTools protocol (real key events, `DOM.setFileInputFiles`
with a sample folder, screenshots). The scripts were in a temporary folder and may be gone.
A simulated Enter only presses a focused button if the key event carries `text: "\r"`.
Quick check: `for f in arcade/*.js; do node --check $f; done`.

## Ideas for next time (none requested or started)
- Safety first: commit to git (ask the user).
- Slideshow and background music in a story room; captions per photo.
- Mouse look and click-to-walk; touch controls for a tablet.
- Mini-map, or a lobby with doors to future rooms (music room, drawing room, diary).
- Save only the changed album; back up photos too (the save file has none); reorder or rename
  doors and worlds.
- Mario uses Nintendo's characters: keep it personal, or rename and redraw before sharing.
