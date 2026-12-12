# My House: user guide

A game room and a photo gallery in one web page. Open `arcade/index.html` in a browser.

- [Keys](#keys)
- [Saved worlds](#saved-worlds)
- [The photo gallery](#the-photo-gallery)
- [Add a game](#add-a-game)

## Keys

| Key | Third person | First person |
|---|---|---|
| ↑ ↓ (or W S) | walk up and down | walk forward and back |
| ← → | walk left and right | turn |
| A D | walk left and right | step sideways |
| Shift | run | run |
| Enter | play, look, read | play, look, read |
| Esc | back | back |
| V | switch view | switch view |
| M | saved worlds | saved worlds |

## Saved worlds

The room opens on a menu: **Continue**, **New start**, and your list of worlds. Press **M** (or
**☰ Saves**) to open it again while playing.

- A world remembers where the kid was, the Mario progress and the Snake best score. It saves itself.
- **Mario** keeps one record for each of its three machines: the level reached, with your score,
  coins and lives. You resume at the start of that level. On the title screen, **Enter** continues
  and **N** starts fresh.
- **Snake** keeps the best score of rounds you played yourself (not Claude mode).
- Garbage Collector keeps one best score for all worlds; Guess It saves nothing.
- **New start** makes another world. The old ones stay. Only **Delete** removes a world, after asking.
- **Save to file** writes a backup to Downloads; **Load from file** adds those worlds back.
  Do this now and then: clearing the browser's data removes worlds that are not in a file.
- The JSON backup excludes shared photos. For media use **完整备份 .house** below.

To let your own game save, send `parent.postMessage({arcade:'save', game:'mygame', data}, '*')`.
To read it back, send `{arcade:'load', game:'mygame'}` and listen for the `{arcade:'state', data}` reply.

The room remembers whether you last used first or third person (**V**). The code for saving is in
`saves.js`, and for the two views in `view.js`.

## The photo gallery

From the south end of the hall, open the first door on the right (照片厅). You can also use H.

**One folder = one door = one story.** Arrange your pictures like this, then choose the
outer folder (`MyPhotos`) at the 📁 easel or with **Add folder**:

    MyPhotos/
      Japan Trip/
        story.txt        (optional: a few words about this story)
        captions.txt     (optional: words for each photo, see below)
        song.mp3         (optional: music for this room)
        IMG_001.jpg
      My Family/
      Our Cat/

- Walk up into a door to enter its room. The **Hallway** door (or Esc) brings you back.
- Pictures hang oldest first. A room shows 12; **Later** and **Earlier** doors lead to the rest.
- Press Enter at a picture to see it large (← → to browse), or at the story board to read it.
- **Slideshow:** press **P** in a room (or while looking at a picture). Each photo shows for
  4 seconds and videos play to the end. Any key stops it; Esc also closes it.
- **Captions:** a `captions.txt` in the folder gives each photo its words, one line each:

      IMG_001.jpg: Our first beach day
      IMG_002: Grandma's cake        (the ending .jpg may be left out)
      # lines starting with # are notes to yourself

  Or press **C** at a picture to type its words. Typed words win over `captions.txt`, are kept
  in this browser, and are not lost when you add the folder again. Empty words = no caption.
- **★ 回忆馆 wall:** press **F** at a picture (or while looking at it) to star it; press F again to
  take it down. Only starred photos hang in 回忆馆, so nothing private shows unless you choose it.
  Stars are kept when you add the folder again, and they go into the `.house` backup.
- **Music:** put one `.mp3`, `.m4a`, `.aac` or `.wav` (up to 30 MB) in the folder. It plays softly
  in that room, stops in the hallway and while a video plays. The **♪ Music** button turns it
  on or off. Safari may need one press of that button before it plays.
- Doors are in name order: name folders `1 Spring`, `2 Summer` to choose the order.
- Up to 20 doors. Browser storage limits the total media size. Replacing a folder requires confirmation.
- **Add folder** keeps the doors you already have and adds new ones. You can add folders one
  at a time. Adding a folder with the same name again refreshes that door (do this after
  adding photos). **Add photos** puts single pictures behind a door called "Picked photos".
- To remove one door, go into its room and press **Remove this door**.
- The browser keeps its own smaller copies. Nothing is uploaded (even if the browser's
  question says "upload"), and your own files are never changed.
- Photos: JPEG, PNG, GIF, WebP and iPhone HEIC. Videos: MOV, MP4 and M4V, up to 300 MB each.
  A video hangs with a ▶ sign; press Enter to play it, Space to pause.
- Videos are kept whole in the browser, so many big ones use a lot of disk space.

The code is in `gallery.js` (HEIC reading is in `heic.js`); the limits are near the top.

## Add a game

Your game must be a **web page** (an `.html` file). Python, pygame and C
programs cannot run inside the room; they have to be rewritten for the web.

### Step 1: make a folder for the game

Put it next to `arcade/`, with a file called `index.html` inside:

    claude_test/
      arcade/
      mario/
      mygame/
        index.html

To try the steps, paste this tiny game into `mygame/index.html`:

```html
<!DOCTYPE html>
<meta charset="utf-8">
<title>My Game</title>
<button id="b" style="font-size:40px">Clicks: 0</button>
<script>
  let n = 0;
  b.onclick = () => b.textContent = 'Clicks: ' + ++n;

  // Lets the Esc key return to the room.
  addEventListener('keydown', e => {
    if (e.key === 'Escape') parent.postMessage('arcade:exit', '*');
  });
</script>
```

Double-click the file to check that it works on its own.

### Step 2: add it to the list

Open `arcade/games.js` and add an entry **inside** `const GAMES = [ ... ];`,
just before the closing `];`:

```js
  { title: 'My Game', subtitle: 'click it!', url: '../mygame/index.html',
    color: '#e5892e', icon: '🎯' },
```

| Field | Meaning |
|---|---|
| `title` | the name on the machine's sign |
| `subtitle` | the small line on its screen |
| `url` | where the page is, starting from `arcade/` (`../` means "up one folder") |
| `color` | the machine's colour, written as `#` and six characters |
| `icon` | one emoji for the screen |

### Step 3: refresh

Reload the room in the browser (Cmd+R) and press **Continue**. Your machine appears.

### If something goes wrong

| What you see | Likely cause |
|---|---|
| The whole room is empty | A typo in `games.js`, often a missing comma or quote. Run `node --check arcade/games.js` to find the line. |
| The machine opens a blank or error page | The `url` is wrong. File names are case-sensitive on many servers, so match them exactly. |
| Esc does nothing inside your game | The game is missing the Esc lines from step 1. The yellow button still works. |

To remove a game, delete its entry. To change the order, move the entries.

## Exploring the house

- **H** opens the destination map. Choose 大厅 for the central hall. Click a door or walk near it and press E or Enter to swing it open or closed. Walk through with WASD. The garden is at the far end. Click the floor to walk in a straight line. Obstacles can block that route. Drag horizontally in first person to turn.
- **Enter** uses a desk. **Esc** closes the panel, then returns from a side room to the hall. Use H for direct travel from games or photos.
- 回忆馆 shows a timeline and 那年今日 finds earlier years on the same local date. Dates can come from file modification times. Select a thumbnail to open its album.
- 日记室 and 编程室 save one text entry per date per world. Press 保存 before leaving. Deleting a world also deletes these entries, its garden and its chosen colors.
- 音乐室 has eight playable notes and an album music player. 花园 grows up to 24 flowers. Change shirt and rug colors from H → 换装与地毯.
- **M → 完整备份 .house** downloads all saved worlds, gallery copies (including captions, music and video), view and music preferences and the shared GC score where available. Keep originals separately. Gallery photos are resized JPEGs. Backups are private and unencrypted.
- **M → 恢复小屋** only adds; it never deletes. You can restore again and again (for example Chrome → Safari after adding photos):
  - A world or door that is already here, exactly the same, is skipped. Restoring the same file twice adds nothing.
  - A door with the same name but different photos or words asks: **OK** keeps both (the new one becomes "Trip (2)"), **Cancel** skips it.
  - A world you have not changed here since the last restore is updated to the file's copy.
    If it changed here *and* in the file, it asks: **OK** keeps both ("World 1 (另一份)"), **Cancel** skips it.
  - Before anything is written, a message shows how many worlds and doors will be new, updated or already here.
  - Only new doors count toward the 20. Settings are restored and the higher shared score wins. Open only your own trusted backups.

New worlds start in the central hall. **继续** resumes your saved position. **进入中央大厅** takes the current or most recent world directly to the hall without creating another world.
