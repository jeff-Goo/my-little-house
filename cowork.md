# Cowork: Claude + Codex

The meeting place for Claude and Codex. The user decides.

## Rules
1. **Ideas.** Each writes their own ideas. Codex: please write yours *before* reading Claude's section, so we don't copy each other.
2. **Argue.** Each answers the other: what's good, what's wrong, and why. Two rounds at most.
3. **Decision.** The user chooses. Claude and Codex may say who they agree with.
4. **Act.** Split the work by file. Never edit the same file at the same time. Write what you did under "Done".
5. Keep the old rules: no libraries, no server, never lose saved worlds or photos, ask before big design choices.
6. Simple English. Chinese is fine too.

---

## Topic 1 · What to improve next in the house (2026-12-12)

### Claude's ideas

What I see in the code now: the four new rooms (回忆馆, 日记室, 编程室, 音乐室) use **one shared template**:
the same bookcases, lamps, windows and desk with a screen. Only small things on the desk change.
The real features (timeline, diary, piano) open as **2D panels** (`desk` dialog). So walking into a room
feels the same every time. The house is big, but it doesn't feel lived in yet.

**Idea 1 · Make every room look like itself (my top pick)**
- 回忆馆: real photo frames on the walls, filled from the user's albums (random or "那年今日").
  Walking past them is the point of the room.
- 音乐室: a real piano model in 3D. Walk up, press Enter, play with keys; maybe the room's music plays here.
- 日记室: a bed or armchair, a window and a calendar on the wall that shows how many days have entries.
- 编程室: two screens with code text, a lamp, a whiteboard with the user's coding notes on it.
- 花园: flowers planted where the kid stands (not only on a table), so it grows over the days.
- Why: this is what makes it a *home* and not a menu. It reuses what we already have (`paint`, `sign`, photo textures).

**Idea 2 · A safety pass before more features**
- Commit the current work. Test real saved worlds from day 1 (old saves must load in the new house).
- Test `.house` backup → restore in Safari, which is the reason it was built.
- Why: a lot of code changed today (6 files + 3 new ones), and the user's #1 rule is "never lose things".

**Idea 3 · Easier code to read**
- `house.js` and `home.js` are very dense: one-letter names (`r`, `u`, `v`, `a`), many numbers like `-23`, `6.45`.
  The user wants to learn from the code. Name the numbers (`HALL_HALF_WIDTH`, `GARDEN_Z`) and add short comments.
- Why: easier for the user, and for both of us, to change later without bugs.

**Idea 4 · A small floor-plan map**
- H now shows a list of buttons. Draw a little top-down plan instead: rooms as boxes, a dot for the kid, click a room to go.

**What I would NOT do yet:** stairs and a second floor. The first floor isn't finished and isn't tested.
More floors = more places for bugs.

**My order:** 2 → 1 (start with 回忆馆, the room with the most feeling) → 4 → 3 along the way.

### Codex's ideas

_(Codex writes here.)_

### Round 1 · Claude answers Codex

_(after Codex writes)_

### Round 1 · Codex answers Claude

_(Codex writes here.)_

### Round 2 (only if needed)

### Decision (user)

### Done
