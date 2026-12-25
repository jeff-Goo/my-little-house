// Saved worlds. Each world remembers where the kid was and how far the games got.
// "New start" adds a world beside the old ones; only Delete removes one.
// Photos are not part of a world: every world shows the same gallery.
'use strict';

const SAVE_KEY = 'gameroom-saves';
const menu = document.getElementById('menu');
const menuList = document.getElementById('worlds');
const menuNote = document.getElementById('menuNote');
const savesButton = document.getElementById('savesButton');
let world = null;                        // the world being played

// ---------------------------------------------------------------- storage

const isWorld = w => w && typeof w.id === 'string' && typeof w.name === 'string';
const validImport = w => isWorld(w) &&
  (!w.room || (typeof w.room === 'object' && Number.isFinite(w.room.x) && Number.isFinite(w.room.z) &&
    Number.isFinite(w.room.face) && Number.isInteger(w.room.page ?? 0) && !(w.room.page < 0))) &&
  (!w.games || typeof w.games === 'object') &&
  [w.shirt,w.rug].every(c => c == null || /^#[0-9a-f]{6}$/i.test(c)) &&
  (w.flowers == null || (Number.isInteger(w.flowers) && w.flowers >= 0 && w.flowers <= 24));

function readSaves() {
  let raw = null;
  try {
    raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return [];
    return JSON.parse(raw).worlds.filter(isWorld);
  } catch {
    // Never write over something unreadable without keeping a copy of it.
    try { if (raw) localStorage.setItem(`${SAVE_KEY}-broken-${Date.now()}`, raw); } catch {}
    return [];
  }
}

// A recovery operation must not treat a damaged or unreadable save as empty.
function checkedWorlds(raw=localStorage.getItem(SAVE_KEY)) {
  if(raw===null) return [];
  const data=JSON.parse(raw);
  if(!Array.isArray(data?.worlds) || !data.worlds.every(isWorld))
    throw Error('本地存档无法完整读取，已停止恢复。');
  return data.worlds;
}

function writeSaves(worlds) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ version: 1, worlds }));
    return true;
  } catch {
    menuNote.textContent = 'This browser would not save. Use "Save to file" to keep a copy.';
    return false;
  }
}

// Replace one world and leave all the others as they are.
function keepWorld() {
  const worlds = readSaves();
  const at = worlds.findIndex(w => w.id === world.id);
  if (at < 0) worlds.push(world);
  else worlds[at] = world;
  writeSaves(worlds);
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ---------------------------------------------------------------- saving the room

let lastSpot = '';

function savePosition() {
  if (!world || menuOpen || switching || (typeof window !== 'undefined' && window.houseGalleryRemote?.())) return;
  if (typeof syncLevel === 'function') syncLevel(); const round = v => Math.round(v * 100) / 100;
  const spot = {
    x: round(kid.x), z: round(kid.z), face: round(kid.face),
    scene, album: inRoom() ? albums[place].name : null, page, lv: kid.level === 1 ? 1 : 0,
  };
  // A villa seat is inside the furniture: save where the kid sat down from.
  if (Number.isFinite(kid.seated?.preX)) Object.assign(spot, { x: round(kid.seated.preX), z: round(kid.seated.preZ) });
  const text = JSON.stringify(spot);
  if (text === lastSpot) return;
  lastSpot = text;
  world.room = spot;
  world.played = Date.now();
  keepWorld();
}

setInterval(savePosition, 1000);
addEventListener('pagehide', savePosition);

// ---------------------------------------------------------------- saving the games

// A game asks for its progress, or hands over new progress.
addEventListener('message', e => {
  const m = e.data;
  if (!world || !playing || e.source !== frameEl.contentWindow || !m || typeof m.game !== 'string') return;
  if (m.arcade === 'load') {
    e.source.postMessage({ arcade: 'state', game: m.game, data: world.games[m.game] || null }, '*');
  } else if (m.arcade === 'save') {
    world.games[m.game] = m.data;
    world.played = Date.now();
    keepWorld();
  }
});

// ---------------------------------------------------------------- loading a world

// Put the kid back where this world left off.
async function enterWorld(chosen, startInLobby = false) {
  if (switching) return;
  switching = true;
  try {
    const guestBlocked = r => typeof houseNet !== 'undefined' && houseNet.isGuest() && !houseNet.canEnterRoom(r);
    let spot = startInLobby || !chosen.room ? { scene: '大厅', x: 0, z: 15, face: Math.PI, page: 0, album: null } : chosen.room;
    const wantRoom = scenes.includes(spot?.scene) ? spot.scene : (spot?.album || (spot?.x > WALL) ? '照片厅' : '游戏室');
    // Only the photo rooms read the albums; every other room opens without touching IndexedDB.
    const photos = !guestBlocked(wantRoom) && (wantRoom === '照片厅' || wantRoom === '回忆馆' || Boolean(spot?.album));
    if (photos && !window.houseGalleryRemote?.()) await ensureGalleryLoaded();
    if (guestBlocked(wantRoom)) spot = { scene: '大厅', x: 0, z: 15, face: Math.PI, page: 0, album: null };
    if (typeof mediaRooms !== 'undefined' && scene) mediaRooms.leave(scene); scene = scenes.includes(spot?.scene) ? spot.scene : '';
    const index = spot && spot.album && !guestBlocked('照片厅') ? albums.findIndex(a => a.name === spot.album) : -1;
    const pages = index < 0 ? 1 : Math.ceil(albums[index].photos.length / PER_PAGE);
    if (wantRoom === '照片厅' || index >= 0 || place >= 0) await arrange(index, index < 0 ? 0 : Math.min(spot.page || 0, pages - 1));
    if (guestBlocked(scene || (index >= 0 || spot?.x > WALL ? '照片厅' : '游戏室'))) { scene = '大厅'; spot = { scene: '大厅', x: 0, z: 15, face: Math.PI, page: 0, album: null }; if (place >= 0) await arrange(-1, 0); }
    resetDoors();
    Object.assign(kid, { x: place>=0 ? WALL+3 : 0, z: 2, face: Math.PI, moving: false });
    if (spot && spot.album && index < 0 && !guestBlocked('照片厅')) {
      Object.assign(kid, { x: WALL + 3, z: 1 });       // that door was removed
    } else if (spot) {
      const fits = restorePosition(spot);
      if (fits) Object.assign(kid, { x: spot.x, z: spot.z, face: spot.face });
    }
    cameraRig.resetHistory();                          // a loaded world starts a fresh camera
    cameraRig.setYaw(0);
    if (!(typeof window !== 'undefined' && window.houseGalleryRemote?.())) { world = chosen; world.room = spot; world.games ||= {}; world.played = Date.now(); lastSpot = ''; keepWorld(); }
    closeMenu();
  } finally {
    switching = false;
  }
}

function newStart() {
  const worlds = readSaves();
  let n = worlds.length + 1;
  while (worlds.some(w => w.name === `World ${n}`)) n++;
  enterWorld({ id: newId(), name: `World ${n}`, created: Date.now(), played: Date.now(), room: null, games: {} });
}

function deleteWorld(w) {
  if (!confirm(`Delete “${w.name}” for good?\nIts diary, project notes, position and game progress will be lost. Photos stay.`)) return;
  writeSaves(readSaves().filter(other => other.id !== w.id));
  if (world && world.id === w.id) world = null;
  showMenu();
}

// ---------------------------------------------------------------- backup file

function saveToFile() {
  savePosition();
  const text = JSON.stringify({ app: 'gameroom', version: 1, worlds: readSaves() }, null, 1);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  link.download = `gameroom-save-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  menuNote.textContent = 'Saved a copy to your Downloads folder (photos are not in it).';
}

// Worlds from a file are added beside what is here; nothing is written over.
async function loadFromFile(file) {
  try {
    const data = JSON.parse(await file.text());
    const found = data.app === 'gameroom' ? data.worlds.filter(validImport) : [];
    if (!found.length) throw new Error('no worlds');
    const worlds = readSaves();
    let added = 0;
    for (const w of found) {
      if (worlds.some(other => JSON.stringify(other) === JSON.stringify(w))) continue;
      const clash = worlds.some(other => other.id === w.id);
      worlds.push(clash ? { ...w, id: newId(), name: `${w.name} (from file)` } : w);
      added++;
    }
    if (writeSaves(worlds)) {
      showMenu();
      menuNote.textContent = added ? `Added ${added} world${added > 1 ? 's' : ''}.` : 'Those worlds are already here.';
    }
  } catch {
    menuNote.textContent = 'That is not a game room save file.';
  }
}

const fileInput = document.getElementById('saveFile');
fileInput.addEventListener('change', async () => {
  if (fileInput.files[0]) await loadFromFile(fileInput.files[0]);
  fileInput.value = '';
});

// ---------------------------------------------------------------- the menu

function summary(w) {
  const parts = [new Date(w.played || w.created || Date.now()).toLocaleString()];
  if (w.room && w.room.album) parts.push(`in “${w.room.album}”`);
  const mario = Object.values(w.games?.mario || {}).filter(Boolean);
  if (mario.length) parts.push(`Ravel Run L${Math.max(...mario.map(m => m.level)) + 1}`);
  if (w.games?.snake?.best) parts.push(`Snake best ${w.games.snake.best}`);
  return parts.join('  ·  ');
}

function element(tag, text, parent, action) {
  const e = document.createElement(tag);
  e.textContent = text;                  // text only: names are never read as HTML
  if (action) e.addEventListener('click', action);
  parent.appendChild(e);
  return e;
}

function showMenu() {
  if ((switching && !menuOpen) || shown >= 0) return;
  savePosition();
  menuOpen = true;
  menu.hidden = false;
  menuNote.textContent = '';
  clearKeys();
  const worlds = readSaves().sort((a, b) => (b.played || 0) - (a.played || 0));
  const current = world && worlds.find(w => w.id === world.id);

  const top = document.getElementById('menuTop');
  top.textContent = '';
  const first = current
    ? element('button', 'Back to the game', top, closeMenu)
    : worlds.length ? element('button', `Continue 继续 — ${worlds[0].name}`, top, () => enterWorld(worlds[0]))
      : element('button', '进入中央大厅', top, newStart);
  if (worlds.length) {
    const target = current || worlds[0];
    element('button', '进入中央大厅', top, () => enterWorld(target, true)).className = 'lobbyLink';
  }
  if (current || worlds.length) element('button', 'New start 重新开始 (old worlds are kept)', top, newStart);

  recoveryShelf.menuButton(top);
  menuList.textContent = '';
  for (const w of worlds) {
    const row = element('div', '', menuList);
    const about = element('div', '', row);
    element('strong', w.name + (current && w.id === current.id ? '  (playing)' : ''), about);
    element('small', summary(w), about);
    if (!current || w.id !== current.id) element('button', 'Load', row, () => enterWorld(w));
    element('button', 'Delete', row, () => deleteWorld(w));
  }
  first.focus();                         // ENTER continues; it never starts over
}

function closeMenu() {
  if (!world) return;
  menuOpen = false;
  menu.hidden = true;
  document.activeElement?.blur();
  clearKeys();
  if (typeof houseImmersion !== 'undefined') houseImmersion.enter();   // straight into the house
}

savesButton.addEventListener('click', () => { savesButton.blur(); showMenu(); });
document.getElementById('toFile').addEventListener('click', saveToFile);
document.getElementById('fromFile').addEventListener('click', () => fileInput.click());

showMenu();

// A reload that only brought the 3D picture back (room.js) goes straight to where the player was.
(() => {
  let resume = false;
  try { resume = sessionStorage.getItem('house-quick-resume') === '1'; sessionStorage.removeItem('house-quick-resume'); } catch {}
  if (!resume) return;
  const enter = () => { const latest = readSaves().sort((a, b) => (b.played || 0) - (a.played || 0))[0]; if (latest) enterWorld(latest); };
  if (typeof window !== 'undefined' && window.__houseBooting) window.addEventListener('house:scripts-ready', enter, { once: true });
  else enter();
})();
