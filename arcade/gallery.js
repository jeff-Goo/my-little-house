// The photo side of the world: a hallway with one door per folder, and behind
// each door a room telling that folder's story. Shares camera and kid with room.js.
// Photos are chosen on this computer and kept in this browser only.
'use strict';

const WALL = HALF_W + 1.2;               // the wall between games and photos
const GZ = -5;                           // the picture wall
const SZ = -GZ;                          // the hallway's south wall, its mirror image (album rooms go on to FRONT_Z)
const FIRST = WALL + 6, GAP = 4;         // where doors and pictures stand
const PORTAL_GAP = 7.6;                  // a 3D portal photo keeps this much wall to the next portal
// Walks along the picture wall: each call gives the next thing's x. Everything owns half a gap on
// each side, so 2D-2D stays GAP, portal-2D is 5.8 m and portal-portal is PORTAL_GAP.
function wallPlacer(x) {
  let before = 0;
  return portal => {
    const half = (portal ? PORTAL_GAP : GAP) / 2;
    if (before) x += before + half;
    before = half;
    return x;
  };
}
// The hallway: a grand corridor with doors on both walls, in pairs, one bay (BAY) from pair to pair. Even
// doors stand on the north wall and look south (rotY 0); odd ones face them from the south wall (rotY PI).
const BAY = 6;
const hallSlot = i => ({ x: FIRST + BAY * Math.floor(i / 2), side: i % 2 ? 'S' : 'N', rotY: i % 2 ? Math.PI : 0 });
const MAX_ALBUMS = 20, PER_PAGE = 12;
const MAX_VIDEO_MB = 300, MAX_MUSIC_MB = 30;
const SLIDE_SECONDS = 4;                 // how long each photo shows in a slideshow
const IMAGES = /\.(jpe?g|png|gif|webp|bmp|avif|heic|heif)$/i;
const VIDEOS = /\.(mov|mp4|m4v)$/i;
const MUSIC = /\.(mp3|m4a|aac|wav|flac)$/i;
const EASEL = { x: WALL + 2.2, z: GZ + 1.1 };
const LIFT_Z = GZ + 1.3;                 // the Starlight Lift's centre; walkable, no collider
const COLORS = [                         // [door, wall] for each album in turn
  ['#c0563c', '#f6dfd3'], ['#2f7f74', '#d9ede6'], ['#46649e', '#dde5f4'],
  ['#a8782a', '#f5e9c8'], ['#7d4f8c', '#ecdff0'], ['#5d7f3a', '#e4edd4'],
];

// { name, story, music, typed: { photo name: words }, wall: { photo name: taken time },
//   photos: [{ name, caption, taken, video, blob, thumb }] }
let albums = [];
let place = -1, page = 0;                // -1 is the hallway, otherwise an album
let items = [], textures = [];           // what stands along the wall right now
let roomSign = null;
let focus = null;                        // the thing the kid is standing at
let shown = -1;                          // the photo (or story) seen large
let switching = false, notice = '';
let hallYaw = 0;                         // third-person orbit, kept while inside an album

// Guest mode: the host's albums, read-only, sent peer to peer by photo-sync.js. The guest's
// own albums wait untouched in localStash (references only, no copies) until leaveRemote().
let remoteMode = false, localStash = null, remoteGen = 0;
let memoryView = null;                   // { ai, pi }: a 回忆馆 photo opened without entering 照片厅
const photoSyncApi = () => (typeof window !== 'undefined' ? window.housePhotoSync : null);
function requestRemote(photo, tier, urgent) {
  const api = photoSyncApi();
  if (!photo || !photo._remote || !api || typeof api.request !== 'function') return;
  try { api.request(photo.id, tier, !!urgent); } catch { /* the picture just stays blank */ }
}
// Host only: tell guests which album or photo is being looked at (photo-sync throttles it).
function nudgeHostView(albumIdx, photoIdx) {
  const api = photoSyncApi();
  if (remoteMode || !api || typeof api.notifyHostView !== 'function') return;
  try { api.notifyHostView(albumIdx, photoIdx); } catch { /* guests just are not nudged */ }
}

// 3D depth photos (photo-depth.js): 'tb' | 'lr' on photo.depth, or null for every ordinary photo.
const depthOf = d => (typeof housePhotoDepth !== 'undefined' ? housePhotoDepth.validDepth(d) : null);
// 3D portal photos (photo-portal.js): 'ply' | 'splat' on photo.portal; photo.blob is an H3D1 scene
// (application/x-house-3d) and photo.thumb its 2D cover. A guest only ever gets JPEG covers.
const PORTAL_MIME = 'application/x-house-3d';
const PORTALS = /\.(ply|spz)$/i;
const MAX_PORTAL_MB = 600;
const portalOf = v => (v === 'ply' || v === 'splat' ? v : null);
const isPortalBlob = b => !!b && b.type === PORTAL_MIME;
const portalAspectOf = v => (typeof v === 'number' && v >= 0.5 && v <= 2.2 ? v : null);

const inRoom = () => place >= 0;
const galleryEnd = () => {
  const last = items.length ? items[items.length - 1].x : 0;
  return inRoom() ? Math.max(WALL + 16, last + 4) : Math.max(FIRST + BAY + 5, last + 5);   // two pairs at least
};
const plural = n => `${n} photo${n === 1 ? '' : 's'}`;

// Words under a photo: what you typed in this browser wins over captions.txt.
function captionOf(album, photo) {
  const typed = album.typed || {};
  return photo.name in typed ? typed[photo.name] : photo.caption || '';
}

// ★ marks a photo for the 回忆馆 walls. Nothing is on a wall until the user stars it.
// The star is kept per album, like typed words, so adding the folder again keeps it.
// It needs the same name AND the same taken time: another photo that happens to
// have the same file name is not starred by mistake.
function onWall(album, photo) {
  if (photo && photo._remote && photo.star === true) return true;   // the host's own ★
  const wall = album.wall || {};
  return Object.hasOwn(wall, photo.name) && wall[photo.name] === (photo.taken ?? null);
}

// Every starred photo, oldest first. memories.js reads only this.
function wallPhotos() {
  return albums.flatMap(album => album.photos
    .map((photo, index) => ({ album, index, photo }))
    .filter(({ photo }) => onWall(album, photo)))
    .sort((a, b) => (a.photo.taken ?? 0) - (b.photo.taken ?? 0));
}

async function toggleWall(i) {
  if (switching || remoteMode) return;
  stopSlides();
  const album = albums[place], photo = album.photos[i];
  const wall = { ...album.wall };
  if (onWall(album, photo)) delete wall[photo.name];
  else wall[photo.name] = photo.taken ?? null;
  switching = true;
  try {
    await commitAlbums(albums.map(a => a === album ? { ...a, wall } : a));
    say(onWall(albums[place], photo) ? `★ “${photo.name}” will hang in 回忆馆.` : `“${photo.name}” taken off the 回忆馆 wall.`, 3000);
    if (shown >= 0) { showLine(); viewerActions.refresh(); }
  } catch { alert('The star could not be saved. Nothing changed.'); }
  finally { switching = false; }
}

// ---------------------------------------------------------------- textures

const easelCard = paint(256, 256, (c, w, h) =>
  label(c, w, h, [['📁', 100, 92], ['add a folder', 30, 190]], '#2c4a52'));
const playSign = paint(128, 128, c => {
  c.fillStyle = '#17142e'; c.fillRect(0, 0, 128, 128);
  c.strokeStyle = '#fff'; c.lineWidth = 8; c.strokeRect(4, 4, 120, 120);
  c.fillStyle = '#ffd23f';
  c.beginPath(); c.moveTo(42, 30); c.lineTo(100, 64); c.lineTo(42, 98); c.fill();
});
const blankCard = paint(320, 240, (c, w, h) => {
  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#9fd3ff'); sky.addColorStop(1, '#fdf1d6');
  c.fillStyle = sky; c.fillRect(0, 0, w, h);
  c.fillStyle = '#6fae62';
  c.beginPath(); c.moveTo(0, h); c.lineTo(110, 110); c.lineTo(190, 185);
  c.lineTo(240, 140); c.lineTo(w, h); c.fill();
  c.fillStyle = '#ffd23f'; c.beginPath(); c.arc(250, 60, 26, 0, 7); c.fill();
});

// Break text into lines that fit. Works for English words and Chinese characters.
function wrap(c, text, width) {
  const lines = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = '';
    const parts = paragraph.match(/[\u2E80-\u9FFF\uFF00-\uFFEF]|[^\s\u2E80-\u9FFF\uFF00-\uFFEF]+|\s+/g);
    for (const part of parts || []) {
      if (line && c.measureText(line + part).width > width) {
        lines.push(line.trimEnd());
        line = part.trimStart();
      } else line += part;
    }
    lines.push(line);
  }
  return lines;
}

function storyBoard(story) {
  return (c, w, h) => {
    c.fillStyle = '#fdf8ea'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#6b4423'; c.lineWidth = 16; c.strokeRect(8, 8, w - 16, h - 16);
    c.fillStyle = '#3d2c1c'; c.textBaseline = 'top';
    c.font = '30px "Trebuchet MS", sans-serif';
    const lines = wrap(c, story, w - 70);
    const max = 11;
    if (lines.length > max) lines.splice(max - 1, lines.length, '… press ENTER');
    lines.forEach((line, i) => c.fillText(line, 35, 40 + i * 40, w - 70));
  };
}

// Pictures the idle preloader has already decoded, newest last. Keyed by the Blob itself, never more
// than WARM_MAX, so memory stays small however many albums there are.
const WARM_MAX = 24, WARM_ECHO = 640;
const warm = new Map();                  // Blob -> { max, canvas }
function warmGet(blob, max) {
  const hit = warm.get(blob);
  if (!hit || hit.max !== max) return null;
  warm.delete(blob);
  warm.set(blob, hit);
  return hit.canvas;
}
function warmPut(blob, max, canvas_) {
  warm.delete(blob);
  warm.set(blob, { max, canvas: canvas_ });
  while (warm.size > WARM_MAX) {
    const [oldest, gone] = warm.entries().next().value;
    warm.delete(oldest);
    gone.canvas.width = gone.canvas.height = 0;      // let the pixels go now, not at the next collection
  }
}

async function textureFrom(blob, max = 512) {
  const small = warmGet(blob, max) || await shrink(blob, max);
  const tex = paint(small.width, small.height, c => c.drawImage(small, 0, 0));
  return { tex, w: small.width, h: small.height };
}

const WALL_PHOTO_SIZE = 1024;
const maxWallTexture = gl.getParameter?.(gl.MAX_TEXTURE_SIZE) || WALL_PHOTO_SIZE;

function wallPhotoSize(count) {
  const touch = window.matchMedia?.('(any-pointer: coarse)')?.matches || navigator.maxTouchPoints > 0;
  // Limit peak memory while the old and new pages overlap during a transition.
  return Math.min(maxWallTexture, !touch && count <= 8 && maxWallTexture >= 2048 ? 1280 : WALL_PHOTO_SIZE);
}

async function wallPhotoTexture(photo, max) {
  if (!photo.video && photo.blob && !isPortalBlob(photo.blob)) {
    try { return await textureFrom(photo.blob, max); }
    catch (error) { if (!photo.thumb) throw error; }
  }
  return textureFrom(photo.thumb, max);
}

// ---------------------------------------------------------------- arranging

// A door cover: a 3D photo shows its clean colour half, never the grey depth strip.
async function coverFrom(blob, depth) {
  const d = depthOf(depth);
  if (!d) return textureFrom(blob);
  const rgb = housePhotoDepth.cropRgbCanvas(await shrink(blob, 1024), d);
  const tex = paint(rgb.width, rgb.height, c => c.drawImage(rgb, 0, 0));
  return { tex, w: rgb.width, h: rgb.height };
}

// The nameplate over a hallway arch: night-blue enamel, gold lettering, the door's own colour.
const PLAQUE_SERIF = 'Georgia, "Songti SC", "Noto Serif SC", "STSong", serif';
function goldInk(c, y0, y1) {
  const g = c.createLinearGradient(0, y0, 0, y1);
  for (const [at, color] of [[0, '#fff4d2'], [0.5, '#f3cd84'], [1, '#cf9447']]) g.addColorStop(at, color);
  return g;
}
function archPlaque(c, w, h, title, note, color) {
  const night = c.createLinearGradient(0, 0, 0, h);
  night.addColorStop(0, '#1d1a40'); night.addColorStop(1, '#0f0c26');
  c.fillStyle = night; c.fillRect(0, 0, w, h);
  c.fillStyle = color; c.fillRect(0, h - 26, w, 26);
  c.strokeStyle = '#d9ab5c'; c.lineWidth = 12; c.strokeRect(6, 6, w - 12, h - 12);
  c.lineWidth = 3; c.strokeRect(24, 24, w - 48, h - 48);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = goldInk(c, 70, 190);
  c.font = `bold 118px ${PLAQUE_SERIF}`;
  c.fillText(title, w / 2, 130, w - 110);
  c.fillStyle = '#e9d9b8';
  c.font = `44px ${PLAQUE_SERIF}`;
  c.fillText(`✦  ${note}  ✦`, w / 2, 238, w - 140);
}

// The hallway's own name, small and quiet over the easel at the way in: the plaques' enamel and gold.
function hallHeader(c, w, h) {
  const night = c.createLinearGradient(0, 0, 0, h);
  night.addColorStop(0, '#1d1a40'); night.addColorStop(1, '#0f0c26');
  c.fillStyle = night; c.fillRect(0, 0, w, h);
  c.strokeStyle = '#b98f48'; c.lineWidth = 3; c.strokeRect(18, 18, w - 36, h - 36);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = goldInk(c, 60, 150);
  c.font = `bold 92px ${PLAQUE_SERIF}`;
  c.fillText('时光长廊', w / 2, 106, w - 120);
  c.fillStyle = '#e9d9b8';
  c.font = `34px ${PLAQUE_SERIF}`;
  c.fillText('✦  PHOTO GALLERY  ·  每扇门后，一段时光  ✦', w / 2, 194, w - 100);
}

// 3D photos hold two halves in one texture: give them up to 2048 px so each half stays sharp.
const depthWallSize = max => Math.max(max, Math.min(maxWallTexture, 2048));

// Decide what stands along the wall, and load its pictures.
async function arrange(newPlace, newPage, opts) {
  const turn = ++arrangeTurn;            // a newer call wins over one still loading pictures
  // Already standing there, built from these very albums: keep the pictures.
  if (newPlace === place && newPage === page && items.length > 0 && arrangedSource === albums &&
      arrangedRemote === remoteMode && !opts?.force) {
    focus = null;
    hallYaw = 0;
    updateMusic();
    return;
  }
  const startGen = remoteGen, source = albums;
  const list = [], made = [];
  const keep = tex => (made.push(tex), tex);
  const door = async (x, to, toPage, title, note, color, cover, coverPhoto) => {
    const d = { type: 'door', ...(typeof x === 'object' ? x : { x }), to, page: toPage, title, color };
    d.sign = keep(to !== null && to >= 0 ? paint(1024, 320, (c, w, h) => archPlaque(c, w, h, title, note, color))
      : paint(512, 160, (c, w, h) => label(c, w, h, [[title, 62, 62], [note, 32, 122]], color)));
    if (coverPhoto && coverPhoto._remote) {
      // The host's cover may still be on its way: a blank card until applyPhotoBlob().
      d.coverId = coverPhoto.id;
      if (cover) {
        try { d.cover = await coverFrom(cover, coverPhoto.depth); keep(d.cover.tex); } catch { d.cover = null; }
      } else requestRemote(coverPhoto, 'thumb');
    } else if (cover) {
      d.cover = await coverFrom(cover, coverPhoto && coverPhoto.depth);
      keep(d.cover.tex);
    }
    list.push(d);
  };

  let head;
  try {
    let title = '';
    if (newPlace < 0) {
      if (!remoteMode) list.push({ type: 'easel', x: EASEL.x });   // guests cannot add folders
      for (const [i, a] of albums.entries()) {
        await door(hallSlot(i), i, 0, a.name, plural(a.photos.length),
          COLORS[i % COLORS.length][0], a.photos[0]?.thumb, a.photos[0]);
      }
      if (!albums.length && !remoteMode) {
        for (let i = 0; i < 3; i++) {
          await door(hallSlot(i), null, 0, 'Your story', 'one folder = one door', COLORS[i][0]);
        }
      }
    } else {
      const a = albums[newPlace], color = COLORS[newPlace % COLORS.length][0];
      title = a.name;
      const next = wallPlacer(WALL + 2.4);
      await door(next(), -1, 0, 'Hallway', 'all the stories', '#6b4423');
      if (newPage === 0 && a.story) {
        list.push({ type: 'story', x: next(), tex: keep(paint(512, 512, storyBoard(a.story))) });
      }
      const first = newPage * PER_PAGE;
      const photos = a.photos.slice(first, first + PER_PAGE);
      const max = wallPhotoSize(photos.length);
      for (const [k, p] of photos.entries()) {
        let picture = null;
        const portal = p.video ? null : portalOf(p.portal);
        const depth = p.video || portal ? null : depthOf(p.depth);
        const size = depth ? depthWallSize(max) : max;
        if (p._remote) {
          // Never fail on a host photo that has not arrived: hang a blank card and ask for it.
          if (p.thumb || p.blob) {
            try { picture = await wallPhotoTexture(p, size); keep(picture.tex); } catch { picture = null; }
          }
          if (!picture) {
            picture = { tex: blankCard, w: 320, h: 240, placeholder: true };
            requestRemote(p, 'thumb');
          }
        } else {
          picture = await wallPhotoTexture(p, size);
          keep(picture.tex);
        }
        const extra = depth ? { depth } : {};
        if (portal) Object.assign(extra, { portal, portalAspect: portalAspectOf(p.portalAspect), portalBlob: isPortalBlob(p.blob) ? p.blob : null });
        list.push({ type: 'photo', x: next(!!portal), i: first + k, video: p.video, pid: p.id, ...extra, ...picture });
      }
      // The Starlight Lift goes to every other part, so it stands on every page.
      if (a.photos.length > PER_PAGE) {
        const numeral = roman(newPage + 1);
        list.push({ type: 'lift', x: next(), pages: Math.ceil(a.photos.length / PER_PAGE), current: newPage, color,
          dial: keep(paint(256, 256, (c, w, h) => label(c, w, h, [[numeral, 110, h / 2 + 6]], '#4A2E1E'))) });
      }
    }
    head = keep(newPlace < 0 ? paint(1024, 256, hallHeader)
      : paint(1024, 128, (c, w, h) => label(c, w, h, [[title, 76, h / 2 + 4]], '#8a4b2a')));
  } catch (error) {
    made.forEach(t => gl.deleteTexture(t));
    throw error;
  }

  if (startGen !== remoteGen || turn !== arrangeTurn) {
    // Session, permissions or destination changed while decoding: discard stale results immediately.
    made.forEach(t => gl.deleteTexture(t));
    return;
  }

  textures.forEach(t => gl.deleteTexture(t));
  if (newPlace < 0 && typeof housePhotoPortal !== 'undefined' && housePhotoPortal.disposeCache) housePhotoPortal.disposeCache(gl);
  const enteredAlbum = newPlace >= 0 && newPlace !== place;
  items = list; textures = made; roomSign = head;
  place = newPlace; page = newPage; focus = null;
  arrangedSource = source; arrangedRemote = remoteMode;
  hallYaw = 0;                           // a jump or a loaded world has no angle to give back
  if (newPlace < 0) keepInHall();
  updateMusic();
  if (remoteMode) fillArrivedPictures();
  else if (enteredAlbum) nudgeHostView(newPlace, -1);
}
// The hallway is as long as its doors need: whoever stands where it has just ended, or where a bench
// has just come (a door was taken down), is moved to the nearest free floor.
function keepInHall() {
  if (typeof kid === 'undefined' || typeof scene !== 'undefined' && scene || !(kid.x > WALL)) return;
  kid.x = Math.min(kid.x, galleryEnd() - 1.8);
  if (hallBlocked(kid.x, kid.z)) kid.z = Math.sign(kid.z) * 3;
}
// The albums array (every commit makes a new one) and mode the wall was last built from.
let arrangedSource = null, arrangedRemote = false, arrangeTurn = 0;

// ---------------------------------------------------------------- guest: the host's albums

function dropTexture(tex) {
  const at = textures.indexOf(tex);
  if (at >= 0) textures.splice(at, 1);
  gl.deleteTexture(tex);
}

// Clear the wall at once (an album swap must never leave stale frames or indices behind).
function dropScene() {
  textures.forEach(t => gl.deleteTexture(t));
  textures = []; items = []; roomSign = null; focus = null;
  arrangedSource = null;
  if (typeof housePhotoPortal !== 'undefined' && housePhotoPortal.disposeCache) housePhotoPortal.disposeCache(gl);
}

// Replace a blank card, missing door cover, or thumb->HD texture in place: yaw and focus kept.
async function upgradeItem(it, photo) {
  if (it.loading) return;
  const gen = remoteGen;
  it.loading = true;
  try {
    if (it.type === 'door') {
      const blob = photo.thumb || (!photo.video && photo.blob);
      if (!blob || it.cover) return;
      const next = await coverFrom(blob, photo.depth);
      if (gen !== remoteGen || !items.includes(it) || it.cover) { gl.deleteTexture(next.tex); return; }
      it.cover = next;
      textures.push(next.tex);
    } else if (it.placeholder || (!it.hdLoaded && !photo.video && photo.blob)) {
      const wantHd = !photo.video && !!photo.blob;
      if (!photo.thumb && !wantHd) return;
      const count = items.filter(x => x.type === 'photo').length;
      const size = wallPhotoSize(count);
      const next = await wallPhotoTexture(photo, it.depth ? depthWallSize(size) : size);
      if (gen !== remoteGen || !items.includes(it)) { gl.deleteTexture(next.tex); return; }
      const oldTex = !it.placeholder ? it.tex : null;
      Object.assign(it, { tex: next.tex, w: next.w, h: next.h, placeholder: false, hdLoaded: wantHd });
      textures.push(next.tex);
      if (oldTex) dropTexture(oldTex);
    }
  } catch { /* a broken picture keeps its blank card */ }
  finally { it.loading = false; }
}

function remotePhotoById(id) {
  for (const [ai, album] of albums.entries()) {
    const pi = album.photos.findIndex(p => p.id === id);
    if (pi >= 0) return { album, photo: album.photos[pi], ai, pi };
  }
  return null;
}

// Pictures that arrived while arrange() was still busy.
function fillArrivedPictures() {
  for (const it of items) {
    const id = it.type === 'door' ? (!it.cover && it.coverId) : ((it.placeholder || !it.hdLoaded) && it.pid);
    const found = id ? remotePhotoById(id) : null;
    if (found && (found.photo.thumb || found.photo.blob)) upgradeItem(it, found.photo);
  }
}

// The photo the viewer shows right now, if any.
function viewedPhoto() {
  if (memoryView) {
    const album = albums[memoryView.ai], photo = album && album.photos[memoryView.pi];
    return photo ? { album, photo } : null;
  }
  const album = albums[place], photo = album && shown >= 0 ? album.photos[shown] : null;
  return photo ? { album, photo } : null;
}

// Re-arrange the gallery once nothing else is switching. A newer swap cancels an older one.
function rebuildRemote(wasInside) {
  const gen = remoteGen;
  const run = async () => {
    if (gen !== remoteGen) return;
    if (switching) { setTimeout(run, 120); return; }
    // Only walk the kid to a hallway door if they are still in the gallery (not sent to 大厅 meanwhile).
    const inGallery = typeof currentRoomName !== 'function' || currentRoomName() === '照片厅';
    try {
      if ((wasInside || inRoom()) && inGallery) await go(-1, 0);
      else {
        switching = true;
        try { await arrange(-1, 0); } finally { switching = false; }
      }
    } catch (error) { console.warn(error); }
    if (typeof memoryWall !== 'undefined' && memoryWall.invalidate) memoryWall.invalidate();
  };
  run();
}

function refreshRemotePage() {
  const gen = remoteGen;
  const keptYaw = hallYaw;
  const run = async () => {
    if (gen !== remoteGen) return;
    if (switching) { setTimeout(run, 120); return; }
    switching = true;
    try {
      await arrange(place, page);
      if (gen === remoteGen && place >= 0) hallYaw = keptYaw;
    } catch (error) { console.warn(error); } finally { switching = false; }
    if (typeof memoryWall !== 'undefined' && memoryWall.invalidate) memoryWall.invalidate();
  };
  run();
}

function closeViewer() {
  if (!viewer.hidden) hide();
  else stopSlides();
}

// Close BOTH the photo lightbox and any open timeline dialog so revoked content never lingers.
function closePhotoOverlays() {
  closeViewer();
  const d = typeof document !== 'undefined' ? document.getElementById('desk') : null;
  if (d && d.open && (d.dataset.mode === 'timeline' || d.dataset.mode === 'lift')) {
    try { d.close(); } catch {}
  }
}

// Called at Guest welcome BEFORE WebRTC connects: freezes & stashes local albums for the whole
// session so local IndexedDB / saved position / backups can never be touched while visiting.
function enterGuestIsolation() {
  const wasInside = inRoom();
  closePhotoOverlays();
  if (!remoteMode) localStash = { albums, place, page };
  remoteMode = true;
  remoteGen++;
  memoryView = null;
  albums = [];
  if (place >= 0) { place = -1; page = 0; }
  dropScene();
  if (typeof memoryWall !== 'undefined' && memoryWall.invalidate) memoryWall.invalidate();
  updateMusic();
  rebuildRemote(wasInside);
  return true;
}

// Clear remote photos (revocation or DataChannel drop) while STAYING in Guest isolation!
function clearRemote() {
  if (!remoteMode) return false;
  const wasInside = inRoom();
  closePhotoOverlays();
  memoryView = null;
  remoteGen++;
  albums = [];
  place = -1; page = 0;
  dropScene();
  if (typeof memoryWall !== 'undefined' && memoryWall.invalidate) memoryWall.invalidate();
  updateMusic();
  rebuildRemote(wasInside);
  return true;
}

function enterRemote(remoteAlbums) {
  if (!Array.isArray(remoteAlbums)) return false;
  const wasInside = inRoom();
  closePhotoOverlays();
  if (!remoteMode) localStash = { albums, place, page };
  remoteMode = true;
  remoteGen++;
  memoryView = null;
  albums = remoteAlbums;
  if (place >= 0) { place = -1; page = 0; }
  dropScene();
  if (typeof memoryWall !== 'undefined' && memoryWall.invalidate) memoryWall.invalidate();
  updateMusic();
  rebuildRemote(wasInside);
  return true;
}

function updateRemote(remoteAlbums) {
  if (!remoteMode || !Array.isArray(remoteAlbums)) return false;
  // Close timeline on manifest replacement so revoked albums/photos never remain indexed.
  const d = typeof document !== 'undefined' ? document.getElementById('desk') : null;
  if (d && d.open && (d.dataset.mode === 'timeline' || d.dataset.mode === 'lift')) { try { d.close(); } catch {} }
  const viewed = !viewer.hidden && storyText.hidden ? viewedPhoto() : null;
  if (!viewer.hidden && !viewed) hide();
  remoteGen++;
  albums = remoteAlbums;
  if (viewed) {
    const found = remotePhotoById(viewed.photo.id);
    if (memoryView && found && onWall(found.album, found.photo)) {
      memoryView = { ai: found.ai, pi: found.pi };
      shown = found.pi;
      showLine(); showWords(); viewerActions.refresh();
    } else if (!memoryView && found && found.ai === place) {
      shown = found.pi;
      showLine(); showWords(); viewerActions.refresh();
    } else hide();
  }
  if (typeof memoryWall !== 'undefined' && memoryWall.invalidate) memoryWall.invalidate();
  if (place >= albums.length) {
    place = -1; page = 0;
    dropScene();
    updateMusic();
    rebuildRemote(true);
    return true;
  }
  if (place >= 0) page = Math.min(page, Math.max(0, Math.ceil(albums[place].photos.length / PER_PAGE) - 1));
  refreshRemotePage();
  return true;
}

// Complete Guest teardown ONLY: restores the user's own untouched local albums.
function leaveRemote() {
  if (!remoteMode) return false;
  const wasInside = inRoom();
  closePhotoOverlays();
  memoryView = null;
  dropScene();
  albums = localStash ? localStash.albums : [];
  place = -1; page = 0;
  remoteMode = false;
  localStash = null;
  remoteGen++;
  if (typeof memoryWall !== 'undefined' && memoryWall.invalidate) memoryWall.invalidate();
  updateMusic();
  rebuildRemote(wasInside);
  return true;
}

// A photo arrived from the host: show it everywhere it is waiting, without re-arranging.
async function applyPhotoBlob(photoId, tier, blob) {
  if (!remoteMode || typeof photoId !== 'string' || !(blob instanceof Blob)) return false;
  const found = remotePhotoById(photoId);
  if (!found) return false;
  const photo = found.photo;
  if (tier === 'hd') photo.blob = blob;
  else if (tier === 'thumb') photo.thumb = blob;
  else return false;
  // The big viewer first: swap the image source cleanly.
  const viewed = !viewer.hidden && storyText.hidden ? viewedPhoto() : null;
  if (viewed && viewed.photo === photo) {
    const src = photo.blob || photo.thumb;
    if (src) {
      if (depthOf(photo.depth)) {
        // Keep the existing cropped thumb visible while the HD crop runs (no blank flash).
        setBigImage(src, photo.depth);
      } else {
        releasePhoto();
        setBigImage(src, null);
      }
      bigImage.hidden = false;
    }
    showLine();
  }
  if (typeof memoryWall !== 'undefined' && memoryWall.updatePhoto) memoryWall.updatePhoto(photoId);
  if (typeof albumLibrary !== 'undefined' && albumLibrary.refreshThumb) albumLibrary.refreshThumb(photoId, blob);
  const waiting = items.filter(it => (it.type === 'door' && it.coverId === photoId && !it.cover)
    || (it.type === 'photo' && it.pid === photoId && (it.placeholder || (tier === 'hd' && !it.hdLoaded))));
  await Promise.all(waiting.map(it => upgradeItem(it, photo)));
  return true;
}

// 回忆馆 for a guest who may see the memory wall but not walk into 照片厅.
function showMemoryPhoto(albumIdx, photoIdx) {
  if (!remoteMode || switching) return false;
  const album = albums[albumIdx], item = album && album.photos[photoIdx];
  if (!item || !onWall(album, item)) return false;
  clearTimeout(slideTimer);
  sliding = false;
  stopClip();
  releasePhoto();
  memoryView = { ai: albumIdx, pi: photoIdx };
  shown = photoIdx;
  storyText.hidden = true;
  showRemoteImage(item);
  showLine();
  showWords();
  viewer.hidden = false;
  viewerActions.refresh();
  clearKeys();
  return true;
}

// A host photo in the big viewer: the best copy we have now, the HD copy asked for first.
function showRemoteImage(item) {
  clip.hidden = true;
  bigImage.hidden = false;
  const src = item.blob || item.thumb;
  if (src) setBigImage(src, item.video ? null : item.depth);
  if (!item.blob) requestRemote(item, 'hd', true);
}

// The big viewer's picture. A 3D photo shows only its colour half (cropped off the main
// thread's way, then swapped in); a newer picture or a close cancels a late crop
// (bigToken is declared next to releasePhoto(), which bumps it).
function setBigImage(blob, depth) {
  const d = depthOf(depth);
  if (!d) { bigImage.src = URL.createObjectURL(blob); return; }
  const token = ++bigToken;
  housePhotoDepth.rgbBlob(blob, d).then(rgb => {
    if (token !== bigToken || !rgb) return;
    const prev = bigImage.getAttribute('src');
    bigImage.src = URL.createObjectURL(rgb);
    if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
  }).catch(error => console.warn(error));
}

const fade = document.getElementById('fade');
const pause = ms => new Promise(ok => setTimeout(ok, ms));

// ---------------------------------------------------------------- changing rooms
// One transition at a time: { kind, t0, commitAt, duration, committed, ... }.
// The room is arranged once, at commitAt or as soon as finish() cuts it short.
// kind: 'tunnel' hallway -> album, 'lift' another part of the same album (both
// drawn by photo-tunnel.js), 'fade' everything else and all reduced motion.
const FADE_MS = 220, REDUCED_FADE_MS = 200;
const GLIDES = Object.freeze({ tunnel: { commitAt: 32000, duration: 33500 }, lift: { commitAt: 350, duration: 700 } });
// The tunnel's music, [frequency, delay, peak, attack, release]: four slow chords (Dmaj9, Bm9, Gmaj9,
// Asus into D) breathe through one another for the whole ride, each voice doubled a hair sharp so it
// shimmers, and a few high notes come on over the first like lights. Every memory that wakes rings one
// small bell, whatever the pace (memoryBell), and three more ring as the album's room appears.
const PAD = [[73.42, 110, 220, 277.18, 329.63], [61.74, 123.47, 185, 293.66, 277.18], [98, 146.83, 246.94, 293.66, 440], [55, 110, 293.66, 329.63, 493.88]]
  .flatMap((chord, k) => chord.map((f, i) => [f, k * 7.4 + i * 0.35, [0.022, 0.015, 0.010, 0.0075, 0.006][i], 3.0, 6.6]));
const ARPEGGIO = [293.66, 440, 554.37, 659.26, 880, 739.99, 1108.73]
  .map((f, i) => [f, 1.4 + i * 1.05, 0.010 - i * 0.0006, 0.05, 2.6]);
const ARRIVAL = [[587.33, 0, 0.012, 0.02, 1.8], [880, 0.08, 0.009, 0.02, 1.8], [1479.98, 0.16, 0.006, 0.02, 1.9]];
const BELLS = [587.33, 739.99, 880, 659.26, 987.77, 880, 1108.73, 739.99, 987.77, 1174.66, 1108.73, 1479.98];
const SONG_MS = 32500;
let transition = null, chordContext = null;

function transitionKind(from, fromPage, to, toPage, refresh) {
  if (from >= 0 && to === from && toPage === fromPage) return refresh ? 'fade' : null;
  const drawn = !reducedMotion() && typeof housePhotoTunnel !== 'undefined' && typeof galleryFx === 'function';
  if (from < 0 && to >= 0) return drawn && housePhotoTunnel.ready(galleryFx()) ? 'tunnel' : 'fade';
  return from >= 0 && to === from && drawn ? 'lift' : 'fade';
}

// Soft sine voices [{ frequency, delay, peak, attack, release }] in seconds; returns
// how to hush them. Silent when music is off or there is no WebAudio.
function playTones(voices) {
  try {
    const Context = typeof AudioContext === 'function' ? AudioContext
      : typeof webkitAudioContext === 'function' ? webkitAudioContext : null;
    if (!musicOn || !Context) return null;
    const audio = chordContext ||= new Context();
    audio.resume?.()?.catch?.(() => {});
    const t0 = audio.currentTime, out = audio.createGain();
    out.connect(audio.destination);
    const tones = voices.map(({ frequency, delay, peak, attack, release }) => {
      const tone = audio.createOscillator(), level = audio.createGain(), at = t0 + delay;
      tone.type = 'sine';
      tone.frequency.value = frequency;
      level.gain.setValueAtTime(0, t0);
      level.gain.setValueAtTime(0, at);
      level.gain.linearRampToValueAtTime(peak, at + attack);
      level.gain.linearRampToValueAtTime(0, at + attack + release);
      tone.connect(level);
      level.connect(out);
      tone.start(at);
      tone.stop(at + attack + release + 0.02);
      return tone;
    });
    return (seconds = 0.08) => {
      const now = audio.currentTime;
      out.gain.cancelScheduledValues(now);
      out.gain.setValueAtTime(1, now);
      out.gain.linearRampToValueAtTime(0, now + seconds);
      for (const tone of tones) tone.stop(now + seconds + 0.01);
    };
  } catch (error) { console.warn(error); return null; }
}
const voiced = list => list.map(([frequency, delay, peak, attack, release]) => ({ frequency, delay, peak, attack, release }));
const tunnelChord = () => playTones(voiced([...PAD, ...PAD.map(([f, ...rest]) => [f * 1.0035, ...rest]), ...ARPEGGIO]));
const arrivalBells = () => playTones(voiced(ARRIVAL));
const memoryBell = i => playTones(voiced([[BELLS[i % BELLS.length], 0, 0.009, 0.015, 1.7], [BELLS[i % BELLS.length] * 2.003, 0.03, 0.003, 0.01, 0.9]]));
const liftBell = () => playTones([{ frequency: 440, delay: 0, peak: 0.04, attack: 0.012, release: 0.9 }]);

// ---- the memories that hang in the tunnel. Every texture made here belongs to the transition
// and dies with it (releaseMemories); one that finishes loading too late is freed on arrival.
const canShow = p => !!(p && (p.thumb || (!p.video && p.blob && !isPortalBlob(p.blob))));

// One entry for each place in the tunnel: a photo, or false for a place left empty. A big album
// is sampled evenly from its first photo to its last, so the walk goes through its whole story;
// a small one comes round again, and with one or two photos some places stay open.
function memoryPlan(photos, slots) {
  const n = photos.length;
  return Array.from({ length: slots }, (_, i) => (n >= slots ? photos[Math.round(i * (n - 1) / (slots - 1))]
    : n < 3 && i % 3 >= Math.max(1, n) ? false : photos[i % n] || null));
}

async function memoryTexture(photo) {
  const touch = window.matchMedia?.('(any-pointer: coarse)')?.matches || navigator.maxTouchPoints > 0;
  const blob = photo.thumb || photo.blob;
  const size = touch || (typeof warm !== 'undefined' && warm.get(blob)?.max === WARM_ECHO) ? WARM_ECHO : WALL_PHOTO_SIZE;
  const made = depthOf(photo.depth) ? await coverFrom(blob, photo.depth) : await textureFrom(blob, size);
  if (typeof gl.texStorage2D === 'function' && gl.generateMipmap) {      // WebGL 2: calm far away, crisp close by
    gl.bindTexture(gl.TEXTURE_2D, made.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  }
  return made;
}

// Never awaited by the glide: each photo lights up in its frame when it is ready. Guests see
// what has already arrived from the host; nothing is asked of the network here.
async function loadMemories(tr, album) {
  const plan = memoryPlan(album.photos.filter(canShow), housePhotoTunnel.SLOTS);
  // The cover on the hallway wall is there from the first frame; its own copy takes over.
  const cover = items.find(d => d.type === 'door' && d.to === tr.to)?.cover;
  tr.echo = plan.map((p, i) => (p === false ? false : !i && cover ? { ...cover, borrowed: true, born: -1e9 } : null));
  const queue = [...new Set(plan.filter(Boolean))];
  const worker = async () => {
    for (let photo; (photo = queue.shift()) && !tr.released;) {
      let made = null;
      try { made = await memoryTexture(photo); } catch (error) { console.warn(error); }
      if (made && tr.released) { gl.deleteTexture(made.tex); return; }
      if (made) tr.textures.push(made.tex);
      const born = performance.now();
      plan.forEach((p, i) => {
        if (p !== photo) return;
        // A picture that will not open leaves its place empty.
        if (made) tr.echo[i] = { ...made, born: tr.echo[i]?.born ?? born };
        else if (!tr.echo[i]) tr.echo[i] = false;
      });
    }
  };
  await Promise.all([worker(), worker()]);
}

// The album's name as light: painted on black, added to the scene.
function memoryTitle(album) {
  const w = 1024, h = 320;
  const tex = paint(w, h, c => {
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.shadowColor = 'rgba(255, 176, 84, 0.75)'; c.shadowBlur = 26;
    c.fillStyle = goldInk(c, 60, 190);
    c.font = `bold 124px ${PLAQUE_SERIF}`;
    c.fillText(album.name, w / 2, 124, w - 90);
    c.shadowBlur = 10;
    c.fillStyle = '#d8a860'; c.fillRect(w / 2 - 150, 212, 300, 2);
    c.font = `42px ${PLAQUE_SERIF}`; c.fillStyle = '#f0d9ae';
    c.fillText([chapterDates(album.photos), plural(album.photos.length)].filter(Boolean).join('  ·  '), w / 2, 258, w - 120);
  });
  return { tex, w, h };
}

function releaseMemories(tr) {
  tr.released = true;
  tr.echo = [];
  tr.title = null;
  for (const tex of tr.textures.splice(0)) gl.deleteTexture(tex);
}

// Interactive tunnel pace: W / Up glides faster (2.8x), S / Down nearly stands still (0.04x) before a photo.
const PACE_FAST = 2.8, PACE_LINGER = 0.04;
// The traveller's own gaze, radians: a mouse pixel, a finger's pixel, a second of A / D. What the hand asks
// for is the aim; the eye follows it softly and then stays there.
const LOOK_MOUSE = 0.0025, LOOK_TOUCH = 0.0045, LOOK_KEYS = 0.9, LOOK_EASE_S = 0.11, TAP_PX = 6, TAP_MS = 600;
const PACE_KEYS = { KeyW: PACE_FAST, ArrowUp: PACE_FAST, KeyS: PACE_LINGER, ArrowDown: PACE_LINGER };
const TURN_KEYS = { KeyA: -1, ArrowLeft: -1, KeyD: 1, ArrowRight: 1 };
// Only Enter leaves the tunnel early; T passes through to push-to-talk (net.js).
const SKIP_KEYS = new Set(['Enter', 'NumpadEnter']);
const DOUBLE_TAP_MS = 400, DOUBLE_TAP_PX = 48;
// The first three rides explain the controls for five seconds; after that the ride is pure cinema.
const HINT_KEY = 'house-tunnel-hint-count', HINT_VISITS = 3, HINT_MS = 5000;
const TUNNEL_HINT = '移动鼠标 / A D 环顾 · W 加速 · S 驻足细看 · Enter 跳过';
function tunnelHint(tr) {
  if (typeof prompt_ === 'undefined' || !prompt_) return;
  let seen = 0;
  try { seen = parseInt(localStorage.getItem(HINT_KEY), 10) || 0; } catch { /* count from zero */ }
  try { localStorage.setItem(HINT_KEY, String(seen + 1)); } catch { /* shown again next time */ }
  prompt_.textContent = seen < HINT_VISITS ? TUNNEL_HINT : '';
  if (seen >= HINT_VISITS) return;
  const style = prompt_.style;
  const restore = () => { if (style) style.opacity = style.transition = ''; };
  let timer = setTimeout(() => {
    if (style) { style.transition = 'opacity .6s ease'; style.opacity = 0; }
    timer = setTimeout(() => {
      if (prompt_.textContent === TUNNEL_HINT) prompt_.textContent = '';
      restore();
    }, 600);
  }, HINT_MS);
  tr.off.push(() => { clearTimeout(timer); restore(); });
}
function stepGlide(tr) {
  if (!tr || tr.revealAt) return tr ? tr.commitAt : 0;
  const now = performance.now(), dt = Math.max(0, now - tr.lastMs);
  tr.lastMs = now;
  tr.elapsed = Math.min(tr.commitAt, tr.elapsed + dt * (tr.speed ?? 1));
  if (tr.kind === 'tunnel') stepGaze(tr, Math.min(dt, 100) / 1000);
  return tr.elapsed;
}
function aimGaze(tr, yaw, pitch) {
  const { LOOK } = housePhotoTunnel, clamp = (v, m) => Math.max(-m, Math.min(m, v));
  tr.aimYaw = clamp(tr.aimYaw + yaw, LOOK.yaw);
  tr.aimPitch = clamp(tr.aimPitch + pitch, LOOK.pitch);
}
function stepGaze(tr, dt) {
  const turn = [...tr.held].reduce((sum, code) => sum + (TURN_KEYS[code] || 0), 0);
  if (turn) aimGaze(tr, Math.sign(turn) * LOOK_KEYS * dt, 0);
  const k = 1 - Math.exp(-dt / LOOK_EASE_S);
  tr.lookYaw += (tr.aimYaw - tr.lookYaw) * k;
  tr.lookPitch += (tr.aimPitch - tr.lookPitch) * k;
}
// Locked mouse-look (home.js look()): true when a tunnel took the movement for its own gaze.
function galleryTransitionLook(dx, dy) {
  const tr = transition;
  if (!tr || tr.kind !== 'tunnel' || tr.revealAt || tr.finishing) return false;
  if (Number.isFinite(dx) && Number.isFinite(dy)) {
    if (tr.press) tr.press.moved += Math.hypot(dx, dy);
    aimGaze(tr, dx * LOOK_MOUSE, -dy * LOOK_MOUSE);
  }
  return true;
}
// Esc while the mouse is locked never arrives as a key (immersion.js lost()). It frees the mouse and the
// ride goes on: the promise of the ride's end while a tunnel is running, else null.
function galleryTransitionRiding() {
  const tr = transition;
  return tr && tr.kind === 'tunnel' && !tr.finishing ? tr.done : null;
}
// Leaving early: the page's own dark fade covers the change and opens on the room.
function leaveEarly(tr) {
  if (tr.kind === 'tunnel' && !tr.revealAt) fade.style.opacity = 1;
  finishTransition(tr);
}
function armCommit(tr) {
  clearTimeout(tr.timer);
  tr.timer = 0;
  if (tr.committed || tr.finishing) return;
  const left = tr.commitAt - tr.elapsed;
  if (left <= 0) { commitTransition(tr).then(() => revealRoom(tr)); return; }
  const speed = tr.speed ?? 1;
  tr.timer = setTimeout(() => { stepGlide(tr); armCommit(tr); }, Math.max(1, Math.ceil(left / speed)));
}

// In the tunnel W and S set the pace, A / D and the mouse or a finger turn the head, and only Enter (or a
// double tap on a touch screen) ends it. The lift ends at any key or tap but T. A hidden page or a lost
// canvas ends both.
function watchTransition(tr) {
  const listen = (target, type, fn, capture) => {
    target.addEventListener(type, fn, capture);
    tr.off.push(() => target.removeEventListener(type, fn, capture));
  };
  const end = () => leaveEarly(tr);
  if (typeof document !== 'undefined' && document.addEventListener) {
    listen(document, 'visibilitychange', () => { if (document.hidden) end(); });
  }
  if (typeof canvas !== 'undefined' && canvas.addEventListener) listen(canvas, 'webglcontextlost', end);
  if (!GLIDES[tr.kind]) return;
  const tunnel = tr.kind === 'tunnel', mine = e => { e.preventDefault(); e.stopPropagation(); };
  // The last pace key pressed wins; letting go gives back whatever is still held.
  const pace = () => {
    stepGlide(tr);
    tr.speed = [...tr.held].reduce((v, code) => PACE_KEYS[code] ?? v, 1);
    if (!tr.revealAt) armCommit(tr);
  };
  const onKeyDown = e => {
    if (tunnel && (e.metaKey || e.ctrlKey || e.altKey)) return;      // a screenshot, another window
    if (e.code === 'KeyT') return;                                   // talking to friends goes on
    if (e.repeat) { if (tr.held.has(e.code)) mine(e); return; }
    mine(e);
    if (!tunnel || SKIP_KEYS.has(e.code)) { end(); return; }
    if (!(e.code in PACE_KEYS || e.code in TURN_KEYS)) return;       // nothing else may open over the ride
    stepGlide(tr);
    tr.held.delete(e.code);
    tr.held.add(e.code);
    if (e.code in PACE_KEYS) pace();
  };
  const onKeyUp = e => {
    if (!tr.held.has(e.code)) return;
    stepGlide(tr);
    tr.held.delete(e.code);
    if (e.code in PACE_KEYS) pace();
  };
  const letGo = () => { stepGlide(tr); tr.held.clear(); tr.press = null; pace(); };
  // Over an open Esc menu the pointer is the menu's.
  const menu = () => !!window.houseImmersion?.hubOpen;
  const onDown = e => {
    if (!tunnel) { mine(e); end(); return; }
    if (menu()) return;
    mine(e);
    if (!tr.press) tr.press = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, at: performance.now(), moved: 0 };
  };
  const onMove = e => {
    const press = tr.press;
    if (menu() || press && press.id !== e.pointerId) return;
    if (press) mine(e);
    else if (e.pointerType === 'touch') return;
    if (window.houseLook?.locked?.()) return;                         // those movements come through home.js
    const from = press || tr.cursor;
    if (from && Number.isFinite(e.clientX - from.x) && Number.isFinite(e.clientY - from.y)) {
      const k = e.pointerType === 'touch' ? LOOK_TOUCH : LOOK_MOUSE;
      if (!tr.revealAt) aimGaze(tr, (e.clientX - from.x) * k, (from.y - e.clientY) * k);
    }
    tr.cursor = { x: e.clientX, y: e.clientY };
    if (press) {
      Object.assign(press, tr.cursor);
      press.moved = Math.max(press.moved, Math.hypot(e.clientX - press.x0, e.clientY - press.y0));
    }
  };
  const onUp = e => {
    const press = tr.press;
    if (!press || press.id !== e.pointerId) return;                   // the press that opened the door
    mine(e);
    tr.press = null;
    const moved = Math.max(press.moved, Math.hypot(e.clientX - press.x0, e.clientY - press.y0) || 0);
    if (e.pointerType !== 'touch' || !(moved < TAP_PX * 2) || performance.now() - press.at > TAP_MS) return;
    const now = performance.now(), last = tr.lastTap;
    tr.lastTap = { at: now, x: e.clientX, y: e.clientY };
    if (last && now - last.at <= DOUBLE_TAP_MS && Math.hypot(e.clientX - last.x, e.clientY - last.y) <= DOUBLE_TAP_PX) end();
  };
  requestAnimationFrame(() => {             // not the key or tap that opened the door
    if (transition !== tr || tr.finishing) return;
    listen(window, 'keydown', onKeyDown, true);
    listen(window, 'pointerdown', onDown, true);
    if (!tunnel) return;
    listen(window, 'keyup', onKeyUp, true);
    listen(window, 'pointermove', onMove, true);
    listen(window, 'pointerup', onUp, true);
    listen(window, 'pointercancel', e => { if (tr.press?.id === e.pointerId) tr.press = null; }, true);
    listen(window, 'blur', letGo);
  });
}

// Fade or glide, change rooms, put the kid by the door they came through.
// Resolves once the new room is arranged and input is free again.
async function go(newPlace, newPage, { refresh = false } = {}) {
  if (switching) return;
  if (typeof galleryLoaded !== 'undefined' && !galleryLoaded && !remoteMode) {
    await ensureGalleryLoaded();
    if (switching) return;                               // something else began meanwhile
  }
  const kind = transitionKind(place, page, newPlace, newPage, refresh);
  if (!kind) return;
  switching = true;
  clearKeys();
  const glide = GLIDES[kind];
  const commitAt = glide ? glide.commitAt : reducedMotion() ? REDUCED_FADE_MS : FADE_MS;
  let resolve;
  const done = new Promise(ok => { resolve = ok; });
  const now = performance.now();
  const tr = transition = { kind, to: newPlace, toPage: newPage, refresh, t0: now, lastMs: now, elapsed: 0, speed: 1, commitAt,
    held: new Set(), press: null, cursor: null, aimYaw: 0, aimPitch: 0, lookYaw: 0, lookPitch: 0, woken: 0, songAt: now,
    duration: glide ? glide.duration : commitAt * 2, dir: newPage > page ? 1 : -1, committed: false, revealAt: 0, timer: 0,
    off: [], echo: [], textures: [], title: null, released: false, passedKid: false, from: undefined, hush: null, commit: null, finishing: false, done, resolve };
  try {
    if (kind === 'lift') tr.hush = liftBell();
    else if (kind === 'tunnel') {
      tr.hush = tunnelChord();
      tunnelHint(tr);
      if (typeof buttons !== 'undefined' && buttons) buttons.hidden = true;     // nothing but the tunnel; galleryPrompt() brings them back
      if (albums[newPlace]) {
        // Pictures and name are a gift, never a condition: the glide goes on without them.
        try { tr.title = memoryTitle(albums[newPlace]); tr.textures.push(tr.title.tex); } catch (error) { console.warn(error); }
        loadMemories(tr, albums[newPlace]).catch(error => console.warn(error));
      }
    } else fade.style.opacity = 1;
    watchTransition(tr);
    armCommit(tr);
  } catch (error) {
    console.warn(error);
    finishTransition(tr);
  }
  return done;
}

// Arranges the new room. Every caller shares the one run.
function commitTransition(tr) {
  return tr.commit ||= (async () => {
    tr.committed = true;
    // The hallway's textures go when the room is arranged: stop borrowing its cover.
    tr.echo = tr.echo.map(m => (m && m.borrowed ? null : m));
    const from = place, fromPage = page, keptYaw = hallYaw;
    try {
      // The album or part may have gone while we were on the way.
      let newPlace = tr.to, newPage = tr.toPage;
      if (newPlace >= 0 && !albums[newPlace]) { newPlace = -1; newPage = 0; }
      if (newPlace >= 0) {
        const last = Math.max(0, Math.ceil(albums[newPlace].photos.length / PER_PAGE) - 1);
        newPage = Math.max(0, Math.min(newPage, last));
      }
      await arrange(newPlace, newPage, { force: tr.refresh });
      let at = items[0] || { x: WALL + 5 };                  // the Hallway door; a guest's empty hallway has nothing
      if (newPlace < 0) at = items.find(d => d.type === 'door' && d.to === from) || at;
      else if (from === newPlace) {
        // Riding to another part: step out of the lift, ready to ride again.
        at = items.find(d => d.type === 'lift') || at;
      }
      // Seen from behind the kid faces us; through their eyes they look along the wall.
      const along = from === newPlace && newPage < fromPage ? -2 : 2;
      // Out in the hallway they stand before the door they came through, looking into the corridor.
      const south = at.side === 'S';
      Object.assign(kid, { x: at.x, z: south ? -(GZ + 2.2) : GZ + 2.2, moving: false,
        face: newPlace < 0 ? (south ? Math.PI : 0) : firstPerson ? along : 0 });
      cameraRig.resetHistory();                            // album rooms are not walked into
      if (cameraRig.setFovScale) cameraRig.setFovScale(1, true);   // a new room starts without telephoto
      // An album opens facing its picture wall; leaving gives back the angle you had.
      if (from < 0 && newPlace >= 0) { hallYaw = tr.yaw0 ?? cameraRig.yaw; cameraRig.setYaw(0); }
      else if (from >= 0 && newPlace < 0) cameraRig.setYaw(keptYaw);
      else {
        hallYaw = keptYaw;                                   // turning to another part
        if (tr.yaw0 !== undefined) cameraRig.setYaw(tr.yaw0);  // the album went while we flew: still in the hallway
      }
    } catch (err) {
      console.error(err);
      say('Those pictures could not be opened. Choose the folder again.', 6000);
    }
  })();
}

function revealRoom(tr) {
  if (tr.finishing) return;
  if (!GLIDES[tr.kind]) { finishTransition(tr); return; }
  tr.revealAt = performance.now();
  if (tr.kind === 'tunnel') {
    // However long the ride took, its music bows out here and the bells of the new room ring.
    try { tr.hush?.(2.4); } catch (error) { console.warn(error); }
    tr.hush = arrivalBells();
  }
  tr.timer = setTimeout(() => {
    tr.hush = null;                                    // an unskipped ride lets its music ring out
    finishTransition(tr);
  }, tr.duration - tr.commitAt);
}

// Safe to call any number of times, at any moment.
function finishTransition(tr = transition) {
  if (!tr) return Promise.resolve();
  if (tr.finishing) return tr.done;
  tr.finishing = true;
  clearTimeout(tr.timer);
  for (const off of tr.off.splice(0)) off();
  try { tr.hush?.(); } catch (error) { console.warn(error); }
  (async () => {
    try { await commitTransition(tr); }
    finally {
      fade.style.opacity = 0;
      if (transition === tr) transition = null;
      switching = false;
      releaseMemories(tr);
      tr.resolve();
    }
  })();
  return tr.done;
}

// What room.js draws while a glide is running. A tunnel first flies the camera through the
// hallway to the arch (the passage in it is already the real one), then replaces the room
// until the album is ready; the lift moves the eye and lays its veil over the room.
const galleryTransitionActive = () => !!transition && !!GLIDES[transition.kind];
const galleryTransitionScene = () => transition?.kind === 'tunnel' && !transition.revealAt
  && glideSeconds(transition) >= housePhotoTunnel.enterAt(transition.from);
const galleryTransitionPassedKid = () => !!transition?.passedKid && place < 0;
const ARCH_Z = GZ + 0.08;                                 // the plane of the hallway passages, and of the south wall's at -ARCH_Z
const SWING_S = 1.6;
// From behind the kid the camera may stand outside the wall of the very door they walk into. As the dive
// begins it swings round to face that door, so it always flies down the corridor and never through a wall.
function swingToDoor(tr, door) {
  if (firstPerson) return;
  tr.yaw0 ??= cameraRig.yaw;
  const to = door.side === 'S' ? Math.PI : 0, turn = Math.atan2(Math.sin(to - tr.yaw0), Math.cos(to - tr.yaw0));
  const k = Math.min(1, glideSeconds(tr) / SWING_S);
  cameraRig.setYaw(tr.yaw0 + turn * k * k * (3 - 2 * k));
}
// Everything that drifts, in the arches and in the tunnel, keeps this one time.
const memoryClock = () => performance.now() / 1000 % 3600;
// Photos as the tunnel wants them: each one lights up over half a second.
const litMemories = tr => tr.echo.map(m => (m ? { tex: m.tex, w: m.w, h: m.h, a: Math.min(1, (performance.now() - m.born) / 500) } : m));
// Seconds into the glide; waits at the commit point while the room is still being arranged.
const glideSeconds = tr => (tr.revealAt ? tr.commitAt + performance.now() - tr.revealAt
  : stepGlide(tr)) / 1000;
function galleryTransitionCamera(cam, aspect) {
  if (galleryTransitionScene()) {
    const glide = housePhotoTunnel.cameraAt(glideSeconds(transition), aspect, transition.from, transition.lookYaw, transition.lookPitch);
    return { ...cam, viewProj: glide.viewProj, eye: glide.eye };
  }
  if (transition?.kind === 'tunnel' && !transition.revealAt && place < 0 && cam.view && cam.eyeLocal) {
    const door = items.find(d => d.type === 'door' && d.to === transition.to);
    if (!door) return cam;
    const south = door.side === 'S', z0 = south ? -ARCH_Z : ARCH_Z;
    // Through their own eyes the dive sets off where they stand; from behind, from the middle of the corridor.
    transition.from ??= housePhotoTunnel.startFrom(!firstPerson ? NaN : south ? z0 - cam.eyeLocal.z : cam.eyeLocal.z - z0);
    swingToDoor(transition, door);
    const glide = housePhotoTunnel.approachAt(glideSeconds(transition), cam, { x: door.x, z: z0, rotY: south ? Math.PI : 0 }, aspect, transition.from,
      transition.lookYaw, transition.lookPitch);
    const { x, y, z } = glide.eye, was = cam.eyeLocal, w = cam.eyeWorld || was;
    if (Math.hypot(x - kid.x, z - kid.z) < 1.7) transition.passedKid = true;
    return { ...cam, ...glide, eyeLocal: glide.eye, eyeWorld: { x: w.x + x - was.x, y: w.y + y - was.y, z: w.z + z - was.z } };
  }
  if (transition?.kind !== 'lift') return cam;
  const { y } = housePhotoTunnel.rideAt(glideSeconds(transition), transition.dir);
  const down = translate(0, -y, 0);                       // the eye rising is the world sinking
  return { ...cam, viewProj: mul(cam.viewProj, down), view: cam.view && mul(cam.view, down),
    eye: cam.eye && { ...cam.eye, y: cam.eye.y + y } };
}
// One bell for each memory as it wakes; and the song comes round again for whoever stands still that long.
function ringMemories(tr, t) {
  const woken = housePhotoTunnel.wokenAt(t, tr.from);
  if (woken > tr.woken) {
    tr.woken = woken;
    if (tr.echo[woken - 1]) memoryBell(woken - 1);
  }
  if (performance.now() - tr.songAt > SONG_MS) {
    tr.songAt = performance.now();
    tr.hush = tunnelChord();
  }
}
function galleryTransitionDraw(aspect) {
  const tr = transition, fx = tr && galleryFx();
  if (!fx) return;
  const t = glideSeconds(tr);
  if (tr.kind === 'tunnel' && !tr.revealAt) ringMemories(tr, t);
  if (tr.kind === 'lift') housePhotoTunnel.drawTunnel(fx, { t, ride: tr.dir }, aspect);
  else if (tr.revealAt) housePhotoTunnel.drawTunnel(fx, { t, clock: memoryClock(), veilOnly: true }, aspect);
  else if (galleryTransitionScene()) {
    housePhotoTunnel.drawTunnel(fx, { t, from: tr.from, lookYaw: tr.lookYaw, lookPitch: tr.lookPitch, clock: memoryClock(), echoTextures: litMemories(tr), title: tr.title }, aspect);
  }
}

// ---------------------------------------------------------------- the lift's chapters
function roman(n) {
  let out = '';
  for (const [value, mark] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
    [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) {
    while (n >= value) { out += mark; n -= value; }
  }
  return out;
}

// "2024年3–5月" from the photos that know when they were taken, or ''.
function chapterDates(photos) {
  const times = photos.map(p => p.taken).filter(t => Number.isFinite(t) && t > 0).sort((a, b) => a - b);
  if (!times.length) return '';
  const [a, b] = [times[0], times[times.length - 1]].map(t => new Date(t));
  const [y0, m0, y1, m1] = [a.getFullYear(), a.getMonth() + 1, b.getFullYear(), b.getMonth() + 1];
  if (y0 !== y1) return `${y0}年${m0}月–${y1}年${m1}月`;
  return m0 === m1 ? `${y0}年${m0}月` : `${y0}年${m0}–${m1}月`;
}

function chapterTitle(album, k) {
  const first = k * PER_PAGE, photos = album.photos.slice(first, first + PER_PAGE);
  return [roman(k + 1), `第 ${first + 1}–${first + photos.length} 张`, chapterDates(photos)].filter(Boolean).join(' · ');
}

// Every chapter of this album in #desk; picking another one rides there.
function openLiftSelector() {
  const album = inRoom() ? albums[place] : null;
  const desk = document.getElementById('desk');
  if (!album || switching || desk.open || album.photos.length <= PER_PAGE) return;
  const openedIn = place, pages = Math.ceil(album.photos.length / PER_PAGE);
  const make = (tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  const choose = k => {
    desk.close();
    if (place === openedIn && k !== page) go(place, k);
  };
  clearKeys();
  desk.replaceChildren();
  desk.oncancel = null;
  desk.dataset.mode = 'lift';
  const exit = make('button', '关闭 ×');
  exit.style.float = 'right';
  exit.onclick = () => desk.close();
  desk.append(exit, make('h2', '✦ 星光观景浮梯'));
  const buttons = Array.from({ length: pages }, (_, k) => {
    const button = make('button', chapterTitle(album, k));
    button.style.display = 'block';
    button.style.width = '100%';
    button.style.textAlign = 'left';
    if (k === page) {
      button.setAttribute('aria-current', 'true');
      button.style.background = '#ffcc73';
      button.style.fontWeight = 'bold';
      button.style.boxShadow = 'inset 0 0 0 2px #a8741f';
    }
    button.onclick = () => choose(k);
    desk.append(button);
    return button;
  });
  let at = page;
  const keys = e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
      const held = buttons.indexOf(document.activeElement);
      at = ((held < 0 ? at : held) + (e.code === 'ArrowUp' ? -1 : 1) + pages) % pages;
      buttons[at].focus();
    } else if (/^[1-9]$/.test(e.key) && !e.repeat && Number(e.key) <= pages) choose(Number(e.key) - 1);
    else return;                             // Enter presses the focused button, Esc closes the dialog
    e.preventDefault();
    e.stopPropagation();
  };
  desk.addEventListener('keydown', keys);
  desk.addEventListener('close', () => {
    desk.removeEventListener('keydown', keys);
    delete desk.dataset.mode;
  }, { once: true });
  desk.showModal();
  buttons[page]?.focus();
}

// ---------------------------------------------------------------- drawing

function floorStrip(x0, x1, z0, z1, color, y = -0.1) {
  box((x0 + x1) / 2, y, (z0 + z1) / 2, x1 - x0, 0.2, z1 - z0, color);
}

function sign(tex, x, y, z, w, h) {
  draw(QUAD, mul(translate(x, y, z), scale(w, h, 1)), null, tex, 1);
}

// Fit a picture inside a box of the given size without stretching it.
// A 3D photo's texture holds colour + depth: it is fitted by its colour half only.
function fit(p, maxW, maxH) {
  const s = p.portal && !p.placeholder && typeof p.portalAspect === 'number' && p.portalAspect > 0 ? { w: p.portalAspect, h: 1 }
    : p.depth && !p.placeholder && typeof housePhotoDepth !== 'undefined'
      ? housePhotoDepth.displaySize(p.w, p.h, p.depth) : p;
  const w = Math.min(maxW, maxH * s.w / s.h);
  return [w, w * s.h / s.w];
}

// ---- the 3D portal viewing gallery: eye-height glass, museum balustrade, viewing runner.
// A portal's glass hangs centred at eye height (first person sees from 1.7 m), so the
// vertical sightline goes straight through the middle of the window. Visitors stand on a
// woven runner behind a low brass-and-walnut balustrade, where the whole window sits
// inside photo-portal.js's safe viewing cone (true parallax, no black edge).
const PORTAL_Y = 1.72;                   // portal glass centre height
const PORTAL_GLASS_Z = GZ + 0.23;        // where the glass (stencil window) sits
const RAIL_Z = GZ + 3.45;                // the balustrade line in front of portal photos
const RAIL_HALF = 1.85;                  // half a balustrade bay around one portal photo
const RAIL_BODY = 0.25;                  // the kid's half width at the end posts
const RAIL_STAND = RAIL_Z + 0.3;         // the closest a visitor stands
const RUNNER_Z0 = GZ + 3.55, RUNNER_Z1 = GZ + 4.65;
const PORTAL_FOCUS_Z = GZ + 4.8, PORTAL_REACH = 1.85;
const PORTAL_MOLDING = 0.18;             // the museum molding is this much wider than photoFrame()
const portalHung = p => !!(p && p.portal && !p.placeholder);

// A hung photo's outer frame: centre height and size. Drawing and picking share it.
function photoFrame(p) {
  const [w, h] = fit(p, 3, 2.3);
  return { y: portalHung(p) ? PORTAL_Y : 2.05, width: w + 0.36, height: h + 0.36 };
}

// One balustrade bay per portal photo; bays that (nearly) touch merge into ONE continuous rail:
// [{ x0, x1, bays, posts }]. At PORTAL_GAP spacing every portal has its own, with open floor between.
// Posts stand at both ends and halfway between two bays; doors, the story stand and
// ordinary photos never get a rail (their own floor strip stays walkable).
function portalRailRuns() {
  const runs = [];
  if (!inRoom()) return runs;
  for (const p of items) {
    if (p.type !== 'photo' || !portalHung(p)) continue;
    const last = runs[runs.length - 1];
    if (last && p.x - RAIL_HALF - last.x1 < 0.5) {
      last.posts.push((last.bays[last.bays.length - 1].x + p.x) / 2);
      last.x1 = p.x + RAIL_HALF;
      last.bays.push(p);
    } else runs.push({ x0: p.x - RAIL_HALF, x1: p.x + RAIL_HALF, bays: [p], posts: [] });
  }
  for (const r of runs) r.posts = [r.x0, ...r.posts, r.x1];
  return runs;
}

// '#rrggbb' a toward b by t (0..1): a warm wash that suits every album's wall colour.
function tintHex(a, b, t) {
  const c = [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t));
  return '#' + c.map(v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
}

// How a door is built on its wall. `n` coordinates are the north wall's; on the south wall the same door is
// turned half round about its own middle, so one description draws both.
function wallPen(d) {
  if (d.side !== 'S') return { box, sign, strip: floorStrip, at: translate };
  const turned = v => 2 * d.x - v, at = (x, y, z) => mul(translate(turned(x), y, -z), rotY(Math.PI));
  return { at, box: (x, y, z, ...rest) => box(turned(x), y, -z, ...rest),
    sign: (tex, x, y, z, w, h) => draw(QUAD, mul(at(x, y, z), scale(w, h, 1)), null, tex, 1),
    strip: (x0, x1, z0, z1, ...rest) => floorStrip(turned(x1), turned(x0), -z1, -z0, ...rest) };
}

// A hallway theme door: a deep ceremonial portal, 3.6 m wide and 3.7 m tall. Four stepped orders
// lead the eye in: ebony, a brass bead, a night-blue cove set with stars, and a lip of light
// around the passage (photo-tunnel.js opens the memory tunnel inside it). [inner r, outer r, front z, colour]
const ARCH_ORDERS = [[1.5, 1.78, 0.44, '#2b1a13'], [1.455, 1.5, 0.48, 'brass'], [1.345, 1.455, 0.3, '#17153a'], [1.3, 1.345, 0.36, 'light']];
let archRings = null;
function drawArchDoor(d, active) {
  const pen = wallPen(d), x = d.x, spring = 1.9, brass = active ? '#ffe08a' : '#c9984a', light = active ? '#ffdc92' : '#efbd6c';
  if (!archRings && typeof housePhotoTunnel !== 'undefined' && typeof mesh === 'function') {
    archRings = ARCH_ORDERS.map(([inner, outer, front]) => mesh(housePhotoTunnel.ringFaces(inner, outer, front)));
  }
  ARCH_ORDERS.forEach(([inner, outer, front, name], i) => {
    const color = name === 'brass' ? brass : name === 'light' ? light : name;
    const glow = name === 'brass' ? (active ? 0.75 : 0.3) : name === 'light' ? 0.8 : i ? 0.45 : 0.1;
    const z = GZ + front / 2, w = outer - inner;
    for (const side of [-1, 1]) pen.box(x + side * (inner + w / 2), spring / 2, z, w, spring, front, color, glow);
    if (archRings) draw(archRings[i], mul(pen.at(x, spring + outer / 2, z), scale(outer * 2, outer, front)), rgb(color), null, glow);
  });
  // Plinths and capitals tie the orders together.
  for (const side of [-1, 1]) {
    pen.box(x + side * 1.64, 0.16, GZ + 0.27, 0.4, 0.32, 0.54, '#1f120d', 0.1);
    pen.box(x + side * 1.64, 0.335, GZ + 0.27, 0.42, 0.035, 0.56, brass, 0.35);
    pen.box(x + side * 1.64, spring, GZ + 0.27, 0.42, 0.1, 0.54, brass, 0.35);
  }
  // Stars in the cove, breathing one after another.
  const beat = reducedMotion() ? 0 : memoryClock() * 1.6;
  for (let k = 0; k < 11; k++) {
    const a = Math.PI * (k + 0.5) / 11, size = (k % 2 ? 0.034 : 0.052) * (1 + 0.25 * Math.sin(beat - k * 0.7));
    pen.box(x + Math.cos(a) * 1.4, spring + Math.sin(a) * 1.4, GZ + 0.31, size, size, 0.03, '#ffe9b8', 1);
  }
  // The keystone carries the door's own colour.
  pen.box(x, spring + 1.62, GZ + 0.26, 0.3, 0.42, 0.54, brass, 0.35);
  pen.box(x, spring + 1.62, GZ + 0.545, 0.2, 0.3, 0.04, d.color, 0.7);
  pen.sign(d.sign, x, 4.07, GZ + 0.3, 2.1, 0.656);
  // A night-blue runner with gold edges, and the tunnel's light spilling out over it.
  pen.strip(x - 1.46, x + 1.46, GZ + 0.2, GZ + 1.75, active ? '#ffe08a' : '#c9984a', -0.085);
  pen.strip(x - 1.38, x + 1.38, GZ + 0.2, GZ + 1.67, '#1b1840', -0.08);
  for (const side of [-1, 1]) pen.strip(x + side * 1.02 - 0.02, x + side * 1.02 + 0.02, GZ + 0.2, GZ + 1.67, light, -0.076);
  const pool = typeof getSoftPool === 'function' && typeof addLight === 'function' ? getSoftPool() : null;
  if (pool) {
    addLight(pool.m, mul(pen.at(x, 0.035, GZ + 1.35), scale(1.35, 1, 1.15)), [1, 0.72, 0.42], active ? 0.62 : 0.4, 'gallery-floor', false, pool.tex);
  }
}

function drawDoor(d) {
  const active = d === focus, x = d.x, { box, sign, strip } = wallPen(d);
  if (place < 0 && d.to !== null && d.to >= 0) { drawArchDoor(d, active); return; }
  box(x, 1.7, GZ + 0.06, 2.6, 3.4, 0.1, active ? '#fff27a' : '#f1d9a0', active ? 1 : 0);
  box(x, 1.6, GZ + 0.12, 2.2, 3.2, 0.1, d.color);
  box(x + 0.8, 1.15, GZ + 0.24, 0.16, 0.16, 0.14, '#ffd23f', 1);
  if (d.cover) {
    const [w, h] = fit(d.cover, 1.7, 1.4);
    box(x, 2.2, GZ + 0.18, w + 0.14, h + 0.14, 0.04, '#fbf6ea', 0.6);
    sign(d.cover.tex, x, 2.2, GZ + 0.21, w, h);
  } else {
    box(x, 2.2, GZ + 0.18, 1.3, 1.1, 0.04, '#fbf6ea', 0.6);
    sign(blankCard, x, 2.2, GZ + 0.21, 1.16, 0.96);
  }
  sign(d.sign, x, 3.95, GZ + 0.2, 2.8, 0.875);
  strip(x - 1, x + 1, GZ + 0.2, GZ + 1.3, active ? '#fff27a' : d.color, -0.08);
}

// A 3D photo hangs in a deeper walnut shadow box with a brass lip around the glass; its
// face is drawn by photo-depth.js in one batch at the end of drawGallery().
function drawDepthPicture(p, frame, w, h) {
  const active = p === focus, y = frame.y, lip = 0.05, lz = GZ + 0.245;
  box(p.x, y, GZ + 0.12, frame.width, frame.height, 0.2, active ? '#fff27a' : '#3e2416', active ? 1 : 0);
  box(p.x, y + h / 2 + lip / 2, lz, w + lip * 2, lip, 0.05, '#c9a24a', 0.35);
  box(p.x, y - h / 2 - lip / 2, lz, w + lip * 2, lip, 0.05, '#c9a24a', 0.35);
  box(p.x - w / 2 - lip / 2, y, lz, lip, h, 0.05, '#b8913e', 0.35);
  box(p.x + w / 2 + lip / 2, y, lz, lip, h, 0.05, '#b8913e', 0.35);
  if (!queueDepthFrame(p.tex, p.w, p.h, p.depth, p.x, y, GZ + 0.23, w, h, 1)) sign(p.tex, p.x, y, GZ + 0.23, w, h);
}

// A 3D portal photo, hung like a museum piece: a warm light wash on the wall, a matte-ebony
// shadow box with stepped walnut molding, a deep velvet cove, a two-step satin-brass window
// lip and brass corner inlays. Its glass is a stencil window into the real scene
// (photo-portal.js); near frames open it in flushPortalFrames(), far ones show the 2D cover.
// Everything stays in front of / around the glass, never over it, and behind z = glass for
// the box body, so the stencil pass depth-tests exactly as before.
function drawPortalPicture(p, frame, w, h) {
  const active = p === focus, y = frame.y;
  const W = frame.width + PORTAL_MOLDING, H = frame.height + PORTAL_MOLDING;
  // From the glass edge outwards: velvet cove, deep-brass chamfer, satin-brass lip, walnut face, ebony bead.
  const cove = 0.035, cham = 0.02, lip = 0.055, bead = 0.07;
  const walnut = '#4a2a17', brass = '#c6a052';
  // Four bars framing the window: [inner offset, width, z centre, depth, colour, glow].
  const ring = (off, width, z, d, color, glow = 0) => {
    const iw = w + off * 2, ih = h + off * 2;
    box(p.x, y + ih / 2 + width / 2, z, iw + width * 2, width, d, color, glow);
    box(p.x, y - ih / 2 - width / 2, z, iw + width * 2, width, d, color, glow);
    box(p.x - iw / 2 - width / 2, y, z, width, ih, d, color, glow);
    box(p.x + iw / 2 + width / 2, y, z, width, ih, d, color, glow);
  };
  // The sconce's light pool washing the wall above and around the frame (two soft steps).
  const wall = inRoom() && COLORS.length ? COLORS[place % COLORS.length][1] : '#f3e6cc';
  box(p.x, y + H / 2 + 0.05, GZ + 0.008, W + 1.1, 1.3, 0.01, tintHex(wall, '#fff0cc', 0.35), 0.3);
  box(p.x, y + H / 2 + 0.12, GZ + 0.016, W + 0.45, 0.9, 0.01, tintHex(wall, '#fff3d6', 0.6), 0.45);
  // Shadow-box body (its face stays behind the glass) and the warm velvet cove lining it.
  box(p.x, y, GZ + 0.11, W, H, 0.2, '#3b2315');
  box(p.x, y, GZ + 0.215, w + 0.2, h + 0.2, 0.01, '#3a1420', 0.18);
  // The molding, stepped forward from the glass: chamfer, walnut face, lip, then the outer bead.
  ring(cove, cham, GZ + 0.245, 0.03, '#9c7a36', 0.2);
  const face = cove + cham;
  ring(face, (W - w) / 2 - face - bead, GZ + 0.25, 0.08, walnut);
  ring(face, lip, GZ + 0.275, 0.05, brass, 0.32);
  ring((W - w) / 2 - bead, bead, GZ + 0.3, 0.06, active ? '#ffe9a0' : '#1d1512', active ? 1 : 0);
  // Delicate brass corner inlays on the walnut face.
  const inset = (W - w) / 2 - bead - 0.06;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    box(p.x + sx * (w / 2 + inset), y + sy * (h / 2 + inset), GZ + 0.293, 0.075, 0.075, 0.01, '#d9b765', 0.4);
  }
  const queued = typeof queuePortalFrame === 'function' && queuePortalFrame(p.tex, p.portalBlob, p.portalBlob, p.x, y, PORTAL_GLASS_Z, w, h, 1);
  if (!queued) sign(p.tex, p.x, y, PORTAL_GLASS_Z, w, h);
}

// The gallery track-spot above a portal: an antique-bronze wall bar holding a short track
// with twin angled warm-amber spot housings (their lenses glow down at the picture).
function drawPortalSconce(p, top, W) {
  const bronze = '#6b4a2b', y = top + 0.42, reach = Math.min(W * 0.27, 0.8);
  box(p.x, y, GZ + 0.03, 0.34, 0.12, 0.06, '#5a3d22');
  box(p.x, y, GZ + 0.2, 0.06, 0.06, 0.34, bronze);
  box(p.x, y, GZ + 0.38, reach * 2 + 0.2, 0.05, 0.06, '#7a5532', 0.1);
  for (const sx of [-1, 1]) {
    box(p.x + sx * reach, y - 0.07, GZ + 0.42, 0.13, 0.15, 0.2, '#4e3420');
    box(p.x + sx * reach, y - 0.155, GZ + 0.46, 0.09, 0.02, 0.09, '#ffd98a', 1);
  }
}

// The museum label beside the frame: dark walnut back, brushed-brass face, two engraved lines.
function drawPortalNameplate(p, W) {
  const x = p.x + W / 2 + 0.2, y = 1.36;
  box(x, y, GZ + 0.03, 0.26, 0.18, 0.04, '#3a2214');
  box(x, y, GZ + 0.056, 0.22, 0.14, 0.012, '#c8a55a', 0.25);
  box(x, y + 0.025, GZ + 0.064, 0.15, 0.016, 0.004, '#5a4020');
  box(x - 0.02, y - 0.02, GZ + 0.064, 0.11, 0.011, 0.004, '#6a4c28');
}

// One continuous balustrade per run of neighbouring portal photos, the woven viewing runner
// behind it (where visitors stand) and a brass medallion in front of each picture.
function drawPortalBalustrades() {
  for (const r of portalRailRuns()) {
    const mid = (r.x0 + r.x1) / 2, len = r.x1 - r.x0;
    // The no-step zone between wall and rail: a darker polished walnut inlay.
    floorStrip(r.x0, r.x1, GZ + 0.15, RAIL_Z - 0.2, '#5c3a22', -0.094);
    // Runner: brass-gold piping, a deep wine border band and a warmer woven field.
    floorStrip(r.x0 - 0.05, r.x1 + 0.05, RUNNER_Z0 - 0.05, RUNNER_Z1 + 0.05, '#c09a48', -0.092);
    floorStrip(r.x0, r.x1, RUNNER_Z0, RUNNER_Z1, '#4c1a26', -0.09);
    floorStrip(r.x0 + 0.14, r.x1 - 0.14, RUNNER_Z0 + 0.14, RUNNER_Z1 - 0.14, '#7a2e3a', -0.088);
    const zc = (RUNNER_Z0 + RUNNER_Z1) / 2;
    for (const p of r.bays) {
      const lit = p === focus;
      box(p.x, 0.016, zc, 0.64, 0.008, 0.36, '#c9a24a', lit ? 0.9 : 0.35);
      box(p.x, 0.016, zc, 0.36, 0.008, 0.64, '#c9a24a', lit ? 0.9 : 0.35);
      box(p.x, 0.021, zc, 0.4, 0.008, 0.22, lit ? '#ffe7a8' : '#e0bd6a', lit ? 1 : 0.45);
      box(p.x, 0.021, zc, 0.22, 0.008, 0.4, lit ? '#ffe7a8' : '#e0bd6a', lit ? 1 : 0.45);
    }
    // Velvet cord and a slim brushed-brass top rail, one piece along the whole run.
    box(mid, 0.78, RAIL_Z, len, 0.07, 0.07, '#7a1e2c', 0.12);
    box(mid, 0.9, RAIL_Z, len, 0.025, 0.04, '#caa451', 0.25);
    // Stanchions: weighted stepped brass base, turned walnut column, brass collar and finial.
    for (const x of r.posts) {
      box(x, 0.025, RAIL_Z, 0.32, 0.05, 0.32, '#7d5f2c');
      box(x, 0.075, RAIL_Z, 0.22, 0.05, 0.22, '#b8913e', 0.15);
      box(x, 0.5, RAIL_Z, 0.08, 0.8, 0.08, '#4a2a17');
      box(x, 0.84, RAIL_Z, 0.12, 0.05, 0.12, '#c9a24a', 0.2);
      box(x, 0.94, RAIL_Z, 0.1, 0.08, 0.1, '#d8b866', 0.35);
    }
  }
}

// ---- the south side of an album room: velvet viewing benches, a carpet runner in front of them, and a
// panelled wainscot with brass uplights. The pictures stay on the north wall alone; this is what you
// stand in front of. Two static batches a room, rebuilt only when its length changes.
const BENCH_Z = 4.1, BENCH_W = 2.1, BENCH_D = 0.62, BENCH_BODY = 0.25;
const SOUTH_Z = FRONT_Z;                 // the inner face of the south wall
// Evenly along the room, well inside it: clear of the way in (west) and of the plants at both ends.
function galleryBenches() {
  if (!inRoom()) return [];
  const x0 = WALL + 4.4, x1 = galleryEnd() - 3, n = Math.max(1, Math.floor((x1 - x0) / 6.4) + 1);
  return n === 1 ? [(x0 + x1) / 2] : Array.from({ length: n }, (_, i) => x0 + (x1 - x0) * i / (n - 1));
}
const gallerySconces = () => {
  const at = galleryBenches();
  return at.length < 2 ? at.flatMap(x => [x - 2.4, x + 2.4]) : [...at.slice(1).map((x, i) => (x + at[i]) / 2)];
};
const galleryBenchHit = (x, z) => Math.abs(z - BENCH_Z) < BENCH_D / 2 + BENCH_BODY &&
  galleryBenches().some(b => Math.abs(x - b) < BENCH_W / 2 + BENCH_BODY);

function southFloorItems() {
  const items = [], put = (x, y, z, w, h, d, color, glow = 0, rx = 0) => items.push({ x, y, z, w, h, d, color, glow, rx });
  // The runner: a wine field in a dark border with brass piping, laid edge to edge so nothing overlaps.
  const x0 = WALL + 1.9, x1 = galleryEnd() - 1.9, z0 = 1.9, z1 = 3.5, mid = (x0 + x1) / 2;
  for (const [inset, wide, color] of [[0, 0.04, '#c09a48'], [0.04, 0.16, '#4c1a26'], [0.2, 0.035, '#c09a48'], [0.235, 0.07, '#5f2230']]) {
    const [a, b, c, d] = [x0 + inset, x1 - inset, z0 + inset, z1 - inset];
    for (const z of [c + wide / 2, d - wide / 2]) put(mid, 0.004, z, b - a, 0.024, wide, color, 0.06);
    for (const x of [a + wide / 2, b - wide / 2]) put(x, 0.004, (c + d) / 2, wide, 0.024, d - c - 2 * wide, color, 0.06);
  }
  put(mid, 0.004, (z0 + z1) / 2, x1 - x0 - 0.61, 0.024, z1 - z0 - 0.61, '#7a2e3a', 0.06);
  for (const x of galleryBenches()) {
    // A woven lozenge in front of each bench.
    for (const [r, color, y] of [[0.3, '#c9a24a', 0.024], [0.255, '#4c1a26', 0.034], [0.1, '#e0bd6a', 0.044]])
      items.push({ x, y: y / 2, z: (z0 + z1) / 2, w: r * 1.42, h: y, d: r * 1.42, color, glow: 0.12, ry: Math.PI / 4 });
    // Walnut frame on four brass-shod legs, a stretcher between them.
    for (const sx of [-1, 1]) {
      const lx = x + sx * (BENCH_W / 2 - 0.16);
      for (const sz of [-1, 1]) {
        const lz = BENCH_Z + sz * (BENCH_D / 2 - 0.1);
        put(lx, 0.195, lz, 0.08, 0.27, 0.08, '#4a2a17', 0.06);
        put(lx, 0.31, lz, 0.115, 0.05, 0.115, '#5a351d', 0.06);
        put(lx, 0.035, lz, 0.1, 0.07, 0.1, '#c9a24a', 0.25);
      }
      put(lx, 0.17, BENCH_Z, 0.05, 0.05, BENCH_D - 0.28, '#4a2a17', 0.06);
    }
    put(x, 0.17, BENCH_Z, BENCH_W - 0.4, 0.045, 0.05, '#4a2a17', 0.06);
    put(x, 0.365, BENCH_Z, BENCH_W, 0.09, BENCH_D, '#5a351d', 0.06);
    put(x, 0.4225, BENCH_Z, BENCH_W - 0.02, 0.025, BENCH_D - 0.02, '#c9a24a', 0.25);
    // A tufted velvet cushion, its edge softened in three steps, and a bolster roll at each end.
    for (const [y, h, inset] of [[0.465, 0.06, 0.05], [0.51, 0.03, 0.075], [0.533, 0.016, 0.12]])
      put(x, y, BENCH_Z, BENCH_W - inset * 2, h, BENCH_D - inset * 2, inset > 0.1 ? '#8b2b3b' : inset > 0.06 ? '#7f2535' : '#74202f', 0.08);
    for (const kx of [-0.5, -0.17, 0.17, 0.5]) for (const kz of [-0.11, 0.11]) put(x + kx, 0.545, BENCH_Z + kz, 0.036, 0.016, 0.036, '#d8b866', 0.3);
    for (const sx of [-1, 1]) {
      const bx = x + sx * (BENCH_W / 2 - 0.17);
      for (let k = 0; k < 3; k++) put(bx, 0.6, BENCH_Z, 0.17, 0.05, 0.186, '#74202f', 0.08, k * Math.PI / 3);
      for (let k = 0; k < 3; k++) put(bx, 0.6, BENCH_Z, 0.17, 0.186, 0.05, '#74202f', 0.08, k * Math.PI / 3);
    }
  }
  return items;
}
function southWallItems() {
  const items = [], end = galleryEnd(), mid = (WALL + end) / 2, long = end - WALL;
  const put = (x, y, z, w, h, d, color, glow = 0) => items.push({ x, y, z, w, h, d, color, glow });
  // Wainscot to match the north wall's: skirting, raised panels, a brass bead under the cap rail.
  put(mid, 0.45, SOUTH_Z - 0.03, long, 0.9, 0.06, '#8a5a34', 0.06);
  put(mid, 0.09, SOUTH_Z - 0.05, long, 0.18, 0.1, '#6b4423', 0.06);
  put(mid, 0.93, SOUTH_Z - 0.06, long, 0.06, 0.12, '#5a351d', 0.06);
  put(mid, 0.875, SOUTH_Z - 0.07, long, 0.02, 0.03, '#c9a24a', 0.25);
  const n = Math.max(1, Math.round(long / 1.6)), w = long / n;
  for (let i = 0; i < n; i++) {
    put(WALL + (i + 0.5) * w, 0.51, SOUTH_Z - 0.07, w - 0.24, 0.5, 0.03, '#7a4d2b', 0.06);
    put(WALL + (i + 0.5) * w, 0.51, SOUTH_Z - 0.09, w - 0.4, 0.34, 0.03, '#95643b', 0.06);
  }
  for (const x of gallerySconces()) {                    // backplate, arm, fluted cup, the lamp glowing up
    put(x, 1.32, SOUTH_Z - 0.02, 0.17, 0.42, 0.04, '#7d5f2c', 0.1);
    put(x, 1.32, SOUTH_Z - 0.045, 0.11, 0.35, 0.03, '#b8913e', 0.2);
    put(x, 1.25, SOUTH_Z - 0.12, 0.035, 0.035, 0.16, '#c9a24a', 0.25);
    for (const [y, r] of [[1.24, 0.045], [1.29, 0.075], [1.34, 0.098], [1.39, 0.112]]) for (const ry of [0, Math.PI / 4]) items.push({ x, y, z: SOUTH_Z - 0.2, w: r * 1.5, h: 0.052, d: r * 1.5, ry, color: '#c9a24a', glow: 0.25 });
    put(x, 1.425, SOUTH_Z - 0.2, 0.16, 0.02, 0.16, '#fff0c0', 1);
    put(x, 1.19, SOUTH_Z - 0.2, 0.03, 0.07, 0.03, '#d8b866', 0.3);
  }
  return items;
}
const southKept = {};
function southBatch(name, build) {
  if (typeof createStaticBatch !== 'function' || typeof drawBatch !== 'function') return;
  const end = galleryEnd(), kept = southKept[name];
  if (!kept || kept.end !== end) {
    if (kept?.batch) gl.deleteBuffer?.(kept.batch.buf);
    southKept[name] = { end, batch: createStaticBatch(build()) };
  }
  if (southKept[name].batch) drawBatch(southKept[name].batch);
}
const drawGalleryBenches = () => southBatch('floor', southFloorItems);
function drawGallerySouth() {
  southBatch('wall', southWallItems);
  const soft = typeof addLight === 'function' && typeof getSoftPool === 'function' ? getSoftPool() : null;
  if (!soft) return;
  // Each lamp washes the wall above it, and warms the floor by the benches.
  for (const x of gallerySconces()) {
    addLight(soft.m, chain(translate(x, 2.05, SOUTH_Z - 0.03), rotX(-Math.PI / 2), scale(0.85, 1, 1.05)), [1, 0.78, 0.44], 0.42, 'gallery-south', false, soft.tex);
    addLight(soft.m, chain(translate(x, 1.62, SOUTH_Z - 0.05), rotX(-Math.PI / 2), scale(0.34, 1, 0.42)), [1, 0.86, 0.58], 0.4, 'gallery-south', false, soft.tex);
    addLight(soft.m, chain(translate(x, 0.075, 4.7), scale(1.5, 1, 0.9)), [1, 0.76, 0.42], 0.16, 'gallery-south', false, soft.tex);
  }
}

// ---- the hallway: panelled walnut and brass sconces between the arches, a starry night-blue runner down the
// middle, velvet benches and warm lamps in the bays, and a brass star over the far bench. Everything stands where
// hallPlan() says, from the doors alone, so it follows every album that comes or goes. Static batches, one a side.
const ARCH_HALF = 1.85;                  // half an arch with its plinths
const FLOOR_PLAQUE_Z = -GZ - 1.0;        // where a cut-away south door shows its name
const HALL_BODY = 0.25;
let hallKept = null;
function hallPlan() {
  const end = galleryEnd();
  if (hallKept && hallKept.items === items && hallKept.end === end) return hallKept;
  for (const b of Object.values(hallKept?.batches || {})) if (b) gl.deleteBuffer?.(b.buf);
  const pairs = Math.round((end - 5 - FIRST) / BAY) + 1, along = n => Array.from({ length: n }, (_, k) => k);
  const doorAt = (side, x) => items.some(d => d.type === 'door' && d.side === side && Math.abs(d.x - x) < 0.01);
  const bays = along(pairs + 1).map(k => FIRST + BAY * (k - 0.5));        // the wall between two arches
  // A place kept for a door still to come: a chart of the stars over a bench.
  const charts = ['N', 'S'].flatMap(side => along(pairs).map(k => ({ side, x: FIRST + BAY * k })).filter(s => !doorAt(s.side, s.x)));
  // The easel has the first bay on the north side; from there benches and lamps take turns.
  const inBay = bays.flatMap((x, k) => [{ side: k % 2 ? 'N' : 'S', x, kind: 'bench' }, { side: k % 2 ? 'S' : 'N', x, kind: 'lamp' }])
    .filter(f => !(f.side === 'N' && f.x < FIRST - 1) && !(f.kind === 'lamp' && f.x > end - 2.5));
  const standing = [...inBay, ...charts.map(s => ({ ...s, kind: 'bench' })), { side: 'N', x: end - 0.62, kind: 'lamp' }, { side: 'S', x: end - 0.62, kind: 'lamp' }]
    .map(f => (f.kind === 'bench' ? { ...f, z: (f.side === 'S' ? 1 : -1) * 4.52, w: 1.7, d: 0.56, h: 0.56 }
      : { ...f, z: (f.side === 'S' ? 1 : -1) * 4.45, w: 0.4, d: 0.4, h: 1.72 }));
  standing.push({ kind: 'bench', side: 'E', x: end - 0.5, z: 0, w: 0.56, d: 1.7, h: 0.56 });
  return hallKept = { items, end, bays, charts, standing, batches: {} };
}
const hallFurniture = () => (inRoom() ? [] : hallPlan().standing);
const hallBlocked = (x, z) => hallFurniture().some(f => Math.abs(x - f.x) < f.w / 2 + HALL_BODY && Math.abs(z - f.z) < f.d / 2 + HALL_BODY);
// Seen from behind without the cut-away there is no south wall, so nothing hangs on it either.
function hallSideHidden(side) {
  const cut = typeof cutawayState !== 'undefined' ? cutawayState : null;
  if (side === 'S' && !firstPerson && !cut) return true;
  return !!cut?.hiddenGroups.has(side === 'S' ? 'gallery-south' : 'gallery-north');
}

// A wall between its doors. `out` is how far a thing's middle stands from the wall.
function hallWallItems(side) {
  const { end, bays, charts } = hallPlan(), list = [], sign = side === 'S' ? 1 : -1;
  const put = (x, y, out, w, h, d, color, glow = 0, more) => list.push({ x, y, z: sign * (SZ - out), w, h, d, color, glow, ...more });
  if (side === 'S') put((WALL + end) / 2, 0.45, 0.03, end - WALL, 0.9, 0.06, '#8a5a34', 0.06);   // drawGallery() has the north one
  // Walnut panelling from arch to arch: skirting, raised panels, a cap rail over a brass bead.
  const doors = items.filter(d => d.type === 'door' && d.side === side).map(d => d.x);
  const edges = [WALL, ...doors.flatMap(x => [x - ARCH_HALF, x + ARCH_HALF]), end];
  for (let k = 0; k < edges.length; k += 2) {
    const a = edges[k], long = edges[k + 1] - a, mid = a + long / 2, n = Math.max(1, Math.round(long / 1.15)), w = long / n;
    if (!(long > 0.2)) continue;
    put(mid, 0.09, 0.05, long, 0.18, 0.1, '#5f3b20', 0.06);
    put(mid, 0.93, 0.06, long, 0.06, 0.12, '#5a351d', 0.06);
    put(mid, 0.875, 0.07, long, 0.02, 0.03, '#c9a24a', 0.25);
    for (let i = 0; i < n; i++) {
      put(a + (i + 0.5) * w, 0.52, 0.065, w - 0.2, 0.56, 0.03, '#7a4d2b', 0.06);
      put(a + (i + 0.5) * w, 0.52, 0.085, w - 0.34, 0.42, 0.03, '#95643b', 0.06);
    }
  }
  // Brushed brass in the middle of every bay: backplate, arm, fluted cup, the lamp glowing up.
  for (const x of bays) {
    put(x, 2.42, 0.02, 0.17, 0.46, 0.04, '#7d5f2c', 0.1);
    put(x, 2.42, 0.045, 0.11, 0.38, 0.03, '#b8913e', 0.2);
    put(x, 2.35, 0.12, 0.035, 0.035, 0.16, '#c9a24a', 0.25);
    for (const [y, r] of [[2.34, 0.045], [2.39, 0.075], [2.44, 0.098], [2.49, 0.112]]) for (const ry of [0, Math.PI / 4]) put(x, y, 0.2, r * 1.5, 0.052, r * 1.5, '#c9a24a', 0.25, { ry });
    put(x, 2.525, 0.2, 0.16, 0.02, 0.16, '#fff0c0', 1);
    put(x, 2.29, 0.2, 0.03, 0.07, 0.03, '#d8b866', 0.3);
  }
  // A framed chart of the night sky: one constellation, joined star to star by fine brass lines.
  const STARS = [[-0.86, -0.22], [-0.55, 0.12], [-0.2, 0.02], [0.08, 0.3], [0.42, 0.2], [0.62, -0.16], [0.9, 0.08]];
  const LOOSE = [[-0.95, 0.42], [-0.3, 0.45], [-0.6, -0.42], [0.1, -0.3], [0.35, -0.45], [0.82, 0.46], [-0.05, -0.05]];
  for (const { x } of charts.filter(s => s.side === side)) {
    const at = 2.25;
    put(x, at, 0.04, 2.5, 1.5, 0.08, '#4a2a17', 0.06);
    put(x, at, 0.085, 2.34, 1.34, 0.03, '#b8913e', 0.25);
    put(x, at, 0.1, 2.26, 1.26, 0.03, '#1b1840', 0.35);
    STARS.forEach(([sx, sy], i) => {
      put(x + sx, at + sy, 0.13, 0.055, 0.055, 0.015, '#ffe9b8', 1, { rz: Math.PI / 4 });
      const next = STARS[i + 1];
      if (next) put(x + (sx + next[0]) / 2, at + (sy + next[1]) / 2, 0.118, Math.hypot(next[0] - sx, next[1] - sy) - 0.09, 0.008, 0.006, '#c9a24a', 0.45, { rz: Math.atan2(next[1] - sy, next[0] - sx) });
    });
    for (const [sx, sy] of LOOSE) put(x + sx, at + sy, 0.12, 0.022, 0.022, 0.01, '#d9cfff', 0.8);
  }
  return list;
}
// The far wall: the same panelling, and a great brass star on night-blue enamel over its bench.
function hallEndItems() {
  const { end } = hallPlan(), list = [];
  const put = (out, y, z, d, h, w, color, glow = 0, rx = 0) => list.push({ x: end - out, y, z, w: d, h, d: w, color, glow, rx });
  put(0.03, 0.45, 0, 0.06, 0.9, 2 * SZ, '#8a5a34', 0.06);
  put(0.05, 0.09, 0, 0.1, 0.18, 2 * SZ, '#5f3b20', 0.06);
  put(0.06, 0.93, 0, 0.12, 0.06, 2 * SZ, '#5a351d', 0.06);
  put(0.07, 0.875, 0, 0.03, 0.02, 2 * SZ, '#c9a24a', 0.25);
  for (let i = 0; i < 8; i++) {
    put(0.065, 0.52, (i - 3.5) * 1.2, 0.03, 0.56, 1.0, '#7a4d2b', 0.06);
    put(0.085, 0.52, (i - 3.5) * 1.2, 0.03, 0.42, 0.86, '#95643b', 0.06);
  }
  // Two squares, one turned: an eight-pointed star; and a smaller one inside it. Each ply stands its own step out.
  [[1.7, '#4a2a17', 0.06], [1.6, '#b8913e', 0.25], [1.52, '#1b1840', 0.35], [0.74, '#c9a24a', 0.4], [0.66, '#241f55', 0.4], [0.2, '#ffe9b8', 1]].forEach(([size, color, glow], ply) => {
    put(0.03 + ply * 0.022, 2.75, 0, 0.02, size, size, color, glow);
    put(0.041 + ply * 0.022, 2.75, 0, 0.02, size, size, color, glow, Math.PI / 4);
  });
  for (let i = 0; i < 8; i++) {
    const a = (i + 0.5) * Math.PI / 4;
    put(0.105, 2.75 + 0.6 * Math.sin(a), 0.6 * Math.cos(a), 0.012, 0.05, 0.05, '#ffe9b8', 1, Math.PI / 4);
  }
  return list;
}
function hallFloorItems() {
  const { end, standing } = hallPlan(), list = [];
  const put = (x, y, z, w, h, d, color, glow = 0, more) => list.push({ x, y, z, w, h, d, color, glow, ...more });
  // The runner: night blue in brass piping, laid edge to edge so nothing overlaps.
  const x0 = WALL + 1.5, x1 = end - 1.5, half = 1.1, mid = (x0 + x1) / 2;
  for (const [inset, wide, color] of [[0, 0.035, '#b8913e'], [0.035, 0.15, '#14112f'], [0.185, 0.03, '#b8913e'], [0.215, 0.05, '#2a2558']]) {
    const a = x0 + inset, b = x1 - inset, c = half - inset;
    for (const s of [-1, 1]) {
      put(mid, 0.004, s * (c - wide / 2), b - a, 0.024, wide, color, 0.08);
      put(s < 0 ? a + wide / 2 : b - wide / 2, 0.004, 0, wide, 0.024, 2 * (c - wide), color, 0.08);
    }
  }
  put(mid, 0.004, 0, x1 - x0 - 0.53, 0.024, 2 * half - 0.53, '#1f1b4a', 0.1);
  // Woven stars: a large one every bay, small ones scattered between, the same on both sides of the middle.
  for (let x = FIRST - BAY / 2; x < x1 - 0.8; x += BAY / 2) {
    for (const [r, color, h] of [[0.34, '#c9a24a', 0.022], [0.29, '#1f1b4a', 0.03], [0.13, '#e6c983', 0.038]])
      put(x, h / 2, 0, r * 1.42, h, r * 1.42, color, 0.14, { ry: Math.PI / 4 });
    for (const [dx, dz, r] of [[0.75, 0.42, 0.05], [1.5, 0, 0.09], [1.5, 0.55, 0.035], [2.25, 0.42, 0.05]]) for (const s of dz ? [-1, 1] : [1])
      if (x + dx < x1 - 0.6) put(x + dx, 0.012, s * dz, r * 1.42, 0.024, r * 1.42, '#d9bd7c', 0.2, { ry: Math.PI / 4 });
  }
  for (const f of standing) {
    if (f.kind === 'lamp') {
      // A slender floor lamp: weighted brass foot, a stem, a pleated linen shade that glows.
      for (const ry of [0, Math.PI / 4]) {
        put(f.x, 0.02, f.z, 0.28, 0.04, 0.28, '#8a6a30', 0.15, { ry });
        for (const [y, r, color, glow] of [[1.40, 0.34, '#f0cf96', 0.75], [1.48, 0.31, '#f4d8a4', 0.8], [1.56, 0.28, '#f7dfb0', 0.85], [1.64, 0.25, '#f9e6bd', 0.85]])
          put(f.x, y, f.z, r, 0.08, r, color, glow, { ry });
      }
      put(f.x, 0.055, f.z, 0.12, 0.03, 0.12, '#c9a24a', 0.25);
      put(f.x, 0.71, f.z, 0.028, 1.3, 0.028, '#b8913e', 0.25);
      put(f.x, 1.7, f.z, 0.04, 0.04, 0.04, '#d8b866', 0.4);
      continue;
    }
    // A velvet bench on brass-shod legs; the one at the far end stands across the hallway.
    const across = f.side === 'E', wide = Math.max(f.w, f.d), deep = Math.min(f.w, f.d);
    const part = (u, y, v, w, h, d, color, glow) => put(f.x + (across ? v : u), y, f.z + (across ? u : v), across ? d : w, h, across ? w : d, color, glow);
    for (const su of [-1, 1]) for (const sv of [-1, 1]) {
      part(su * (wide / 2 - 0.12), 0.2, sv * (deep / 2 - 0.09), 0.06, 0.26, 0.06, '#4a2a17', 0.06);
      part(su * (wide / 2 - 0.12), 0.035, sv * (deep / 2 - 0.09), 0.075, 0.07, 0.075, '#c9a24a', 0.25);
    }
    part(0, 0.365, 0, wide, 0.07, deep, '#5a351d', 0.06);
    part(0, 0.41, 0, wide - 0.02, 0.02, deep - 0.02, '#c9a24a', 0.25);
    for (const [y, h, inset, color] of [[0.455, 0.07, 0.04, '#2c2560'], [0.505, 0.03, 0.065, '#332b6e'], [0.528, 0.016, 0.11, '#3a317a']])
      part(0, y, 0, wide - inset * 2, h, deep - inset * 2, color, 0.1);
    for (const u of [-0.5, 0, 0.5]) part(u, 0.539, 0, 0.034, 0.014, 0.034, '#d8b866', 0.3);
  }
  return list;
}
function corridorBatch(name, build) {
  if (typeof createStaticBatch !== 'function' || typeof drawBatch !== 'function') return;
  const { batches } = hallPlan();
  if (!(name in batches)) batches[name] = createStaticBatch(build());
  if (batches[name]) drawBatch(batches[name]);
}
// Called inside the wall's own cut-away group. side: 'N', 'S' or 'E'.
function drawHallWall(side) {
  corridorBatch(side, side === 'E' ? hallEndItems : () => hallWallItems(side));
  if (side === 'N' && roomSign) {
    // The hallway's name, over the easel at the way in, well clear of the first plaque.
    box(WALL + 2.1, 3.72, GZ + 0.03, 3.3, 0.88, 0.06, '#4a2a17', 0.06);
    box(WALL + 2.1, 3.72, GZ + 0.07, 3.18, 0.8, 0.04, '#b8913e', 0.3);
    sign(roomSign, WALL + 2.1, 3.72, GZ + 0.1, 3.04, 0.76);
  }
  const soft = typeof addLight === 'function' && typeof getSoftPool === 'function' ? getSoftPool() : null;
  if (!soft) return;
  if (side === 'E') {
    addLight(soft.m, chain(translate(galleryEnd() - 0.02, 2.75, 0), rotY(Math.PI / 2), rotX(Math.PI / 2), scale(1.9, 1, 1.9)), [1, 0.78, 0.44], 0.3, 'gallery-east', false, soft.tex);
    return;
  }
  const s = side === 'S' ? 1 : -1, group = side === 'S' ? 'gallery-south' : 'gallery-north';
  for (const x of hallPlan().bays) {
    addLight(soft.m, chain(translate(x, 2.95, s * (SZ - 0.03)), rotX(-Math.PI / 2), scale(0.8, 1, 0.95)), [1, 0.78, 0.44], 0.4, group, false, soft.tex);
    addLight(soft.m, chain(translate(x, 2.68, s * (SZ - 0.05)), rotX(-Math.PI / 2), scale(0.32, 1, 0.38)), [1, 0.86, 0.58], 0.36, group, false, soft.tex);
  }
}
// What stands on the floor stays when a wall is cut away.
function drawHallFloor() {
  corridorBatch('floor', hallFloorItems);
  const soft = typeof addLight === 'function' && typeof getSoftPool === 'function' ? getSoftPool() : null;
  if (soft) for (const f of hallPlan().standing) if (f.kind === 'lamp') {
    addLight(soft.m, mul(translate(f.x, 0.03, f.z - Math.sign(f.z) * 0.25), scale(1.1, 1, 0.8)), [1, 0.76, 0.42], 0.34, 'gallery-floor', false, soft.tex);
  }
}
// A south door hangs on a wall that is often cut away (the camera stands behind it): then its runner stays
// and its nameplate lies on it, readable from where the camera is.
function drawSouthDoor(d, tagged) {
  if (!hallSideHidden('S')) { tagged('gallery-south', () => drawDoor(d)); return; }
  const active = d === focus, story = d.to !== null && d.to >= 0;
  floorStrip(d.x - 1.46, d.x + 1.46, SZ - 1.75, SZ - 0.2, active ? '#ffe08a' : '#c9984a', -0.085);
  floorStrip(d.x - 1.38, d.x + 1.38, SZ - 1.67, SZ - 0.2, story ? '#1b1840' : d.color, -0.08);
  draw(QUAD, chain(translate(d.x, 0.045, FLOOR_PLAQUE_Z), rotX(-Math.PI / 2), scale(2, story ? 0.625 : 0.56, 1)), null, d.sign, 1);
}

function drawPicture(p) {
  const active = p === focus, frame = photoFrame(p), y = frame.y;
  const [w, h] = fit(p, 3, 2.3);
  if (portalHung(p)) {
    // Museum treatment; its balustrade and runner come from drawPortalBalustrades().
    const W = frame.width + PORTAL_MOLDING;
    drawPortalPicture(p, frame, w, h);
    drawPortalSconce(p, y + (frame.height + PORTAL_MOLDING) / 2, W);
    drawPortalNameplate(p, W);
    return;
  }
  if (p.depth && !p.placeholder && typeof queueDepthFrame === 'function') {
    drawDepthPicture(p, frame, w, h);
    box(p.x, y + h / 2 + 0.55, GZ + 0.35, 0.7, 0.12, 0.5, '#c9a227');
    box(p.x, y + h / 2 + 0.48, GZ + 0.45, 0.5, 0.05, 0.25, '#fff6c0', 1);
    floorStrip(p.x - 1.2, p.x + 1.2, GZ + 0.3, GZ + 1.7, active ? '#f6dca4' : '#d9ad76', -0.085);
    return;
  }
  box(p.x, y, GZ + 0.08, frame.width, frame.height, 0.12, active ? '#fff27a' : '#6b4423', active ? 1 : 0);
  box(p.x, y, GZ + 0.13, w + 0.16, h + 0.16, 0.08, '#fbf6ea', 0.6);
  sign(p.tex, p.x, y, GZ + 0.18, w, h);
  if (p.video) sign(playSign, p.x, y, GZ + 0.2, 0.55, 0.55);
  box(p.x, y + h / 2 + 0.55, GZ + 0.35, 0.7, 0.12, 0.5, '#c9a227');
  box(p.x, y + h / 2 + 0.48, GZ + 0.45, 0.5, 0.05, 0.25, '#fff6c0', 1);
  floorStrip(p.x - 1.2, p.x + 1.2, GZ + 0.3, GZ + 1.7, active ? '#f6dca4' : '#d9ad76', -0.085);
}

function drawStand(it) {
  const active = it === focus, big = it.type === 'story';
  const y = big ? 2.1 : 1.55, size = big ? 2.9 : 1.15, z = big ? GZ + 0.1 : EASEL.z;
  if (!big) for (const dx of [-0.45, 0.45]) box(it.x + dx, 0.6, z, 0.1, 1.2, 0.1, '#6b4423');
  box(it.x, y, z, size + 0.2, size + 0.2, 0.1, active ? '#fff27a' : '#6b4423', active ? 1 : 0);
  sign(big ? it.tex : easelCard, it.x, y, z + 0.07, size, size);
}

function drawGallery() {
  if (typeof wakeGallery === 'function') wakeGallery();
  const end = galleryEnd();
  const tagged = typeof cutGroup === 'function' ? cutGroup : (group, fn) => fn();
  const wallColor = inRoom() ? COLORS[place % COLORS.length][1] : '#f3e6cc';
  const corridor = !inRoom() && typeof drawHallWall === 'function';
  tagged('gallery-floor', () => {
    for (let z = GZ, i = 0; z < FRONT_Z; z += 1, i++) {
      floorStrip(WALL, end, z, Math.min(z + 0.96, FRONT_Z), ['#a9713f', '#b57c47', '#9f6838'][i % 3]);
    }
    floorStrip(WALL, end, GZ, FRONT_Z, '#6e4525', -0.14);
  });
  tagged('gallery-north', () => {
    box((WALL + end) / 2, 2.5, GZ - 0.2, end - WALL, 5, 0.4, wallColor);
    box((WALL + end) / 2, 0.45, GZ + 0.03, end - WALL, 0.9, 0.06, '#8a5a34');
    if (corridor) drawHallWall('N');
    else if (roomSign) sign(roomSign, WALL + 8, 4.75, GZ + 0.25, 5.6, 0.7);
  });
  tagged('gallery-east', () => {
    box(end + 0.2, 2.5, (GZ + FRONT_Z) / 2, 0.4, 5, FRONT_Z - GZ, '#e4d2b0');
    if (corridor) drawHallWall('E');
  });
  if (inRoom()) tagged('gallery-west', () => box(WALL - 0.2, 2.5, (GZ + FRONT_Z) / 2, 0.4, 5, FRONT_Z - GZ, '#e4d2b0'));

  // Doors and pictures hang on their wall and go with it; easels stand free.
  for (const it of items) {
    if (it.type === 'door' && it.side === 'S') drawSouthDoor(it, tagged);
    else if (it.type === 'door') tagged('gallery-north', () => drawDoor(it));
    else if (it.type === 'photo') tagged('gallery-north', () => drawPicture(it));
    else if (it.type === 'story') tagged('gallery-north', () => drawStand(it));
    else if (it.type === 'lift') continue;                  // last: its glass blends over the rest
    else drawStand(it);
  }
  // The museum balustrades and viewing runners stand on the floor (never cut away with the
  // wall), and go before the portal windows so their posts depth-test in front of the glass.
  if (typeof drawPortalBalustrades === 'function') drawPortalBalustrades();
  if (inRoom() && typeof drawGalleryBenches === 'function') drawGalleryBenches();
  if (corridor) drawHallFloor();
  // Every 3D photo face of this room in one program switch (nothing to do without one).
  if (typeof flushDepthFrames === 'function') flushDepthFrames();
  // Then every 3D portal window (before the characters, so they depth-test in front of it).
  if (typeof flushPortalFrames === 'function') flushPortalFrames();

  // Plants at both ends of an album room.
  for (const x of corridor ? [] : [WALL + 0.9, end - 0.8]) {
    box(x, 0.35, 4.6, 0.6, 0.7, 0.6, '#b5533c');
    box(x, 1.0, 4.6, 0.9, 0.7, 0.9, '#3f8f4f');
    box(x, 1.55, 4.6, 0.55, 0.5, 0.55, '#52a862');
  }

  // Floating candles high over the arches and the pictures (hogwarts-magic.js).
  if (typeof houseWizardry !== 'undefined') houseWizardry.drawGallery(clock, WALL, end, corridor);

  const lift = inRoom() && items.find(it => it.type === 'lift');
  if (lift && typeof housePhotoTunnel !== 'undefined' && typeof galleryFx === 'function') {
    const fx = galleryFx();
    if (fx) housePhotoTunnel.drawLift(fx, lift, { active: lift === focus, z: LIFT_Z });
  }

  // The passages inside the hallway arches, after the scenery so it can hide them.
  if (place < 0 && typeof housePhotoTunnel !== 'undefined' && typeof galleryFx === 'function') {
    const fx = galleryFx();
    if (fx) {
      // The door being entered already shows the photos and the name that wait inside.
      const tr = transition?.kind === 'tunnel' && !transition.released ? transition : null, t = tr ? glideSeconds(tr) : 0;
      const shown = d => (d.side === 'S' ? !hallSideHidden('S') : !fx.hidden('gallery-north'));
      const doors = items.filter(d => d.type === 'door' && d.to !== null && d.to >= 0 && shown(d)).map(d => (tr && d.to === tr.to
        ? { x: d.x, side: d.side, rotY: d.rotY, cover: d.cover, photos: litMemories(tr), title: tr.title, lead: housePhotoTunnel.leadAt(t),
          titleGlow: housePhotoTunnel.titleAt(t), streak: housePhotoTunnel.cameraAt(t, 1, tr.from).streak }
        : { x: d.x, side: d.side, rotY: d.rotY, cover: d.cover }));
      housePhotoTunnel.drawPortal(fx, doors, { x: kid.x, z: kid.z },
        { z: ARCH_Z, clock: memoryClock(), reducedMotion: reducedMotion() });
    }
  }
}

// Where the gallery sits in the world (album rooms are drawn in local coordinates).
function galleryOrigin() {
  const r = typeof wings !== 'undefined' && wings.find(w => w.name === '照片厅');
  return r ? { x: r.x, z: r.z } : { x: 0, z: 0 };
}

// ---------------------------------------------------------------- walking

// Walking up into a door goes through it.
function galleryStep(dz) {
  const side = dz < -0.5 && kid.z < GZ + 1.15 ? 'N' : dz > 0.5 && kid.z > SZ - 1.15 ? 'S' : '';
  if (!side) return;
  const d = items.find(it => it.type === 'door' && it.to !== null && (it.side || 'N') === side && Math.abs(kid.x - it.x) < 0.8);
  if (d) go(d.to, d.page);
}

// The museum balustrade is solid, but only across its own X span: the kid stops on the
// viewing runner (RAIL_STAND), while z in [RAIL_STAND, FRONT_Z] stays open for strolling the
// whole room, and the hallway door, other doors and ordinary photos keep their wall strip.
// Coming along the wall from the side, the end post stops the kid instead.
function galleryRailClamp(oldX, oldZ) {
  if (!inRoom() || !(kid.z < RAIL_STAND)) return false;
  for (const r of portalRailRuns()) {
    const a = r.x0 - RAIL_BODY, b = r.x1 + RAIL_BODY;
    if (!(kid.x > a && kid.x < b)) continue;
    if (!(oldX > a && oldX < b) && oldZ < RAIL_STAND) kid.x = oldX;
    else kid.z = RAIL_STAND;
    return true;
  }
  return false;
}

// The benches are solid: slide along the side that is free, or stop.
function galleryBenchClamp(oldX, oldZ) {
  if (!inRoom() || !galleryBenchHit(kid.x, kid.z) || galleryBenchHit(oldX, oldZ)) return false;
  if (!galleryBenchHit(kid.x, oldZ)) kid.z = oldZ;
  else if (!galleryBenchHit(oldX, kid.z)) kid.x = oldX;
  else { kid.x = oldX; kid.z = oldZ; }
  return true;
}

// Is the kid standing at this item? Portal photos are looked at from the viewing runner
// behind their balustrade; everything else from right in front of it.
function standingAt(it) {
  if (it.type === 'easel') return Math.hypot(kid.x - it.x, kid.z - EASEL.z) < 2;
  if (it.type === 'photo' && portalHung(it)) return kid.z < PORTAL_FOCUS_Z && Math.abs(kid.x - it.x) < PORTAL_REACH;
  return (it.side === 'S' ? kid.z > SZ - 3.4 : kid.z < GZ + 3.4) && Math.abs(kid.x - it.x) < 1.7;
}

// The optical telephoto for portal photos (first person, album rooms only): standing near a
// portal's viewing spot and facing it, the lens eases in so the glass window fills about
// ZOOM_FILL of the screen; turning away, walking off, 3P or leaving releases it to 1.
const ZOOM_REACH = 2.2, ZOOM_FILL = 0.72;
const zoomRamp = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
function galleryFovScale(aspect) {
  if (!firstPerson || !inRoom() || switching || shown >= 0 || kid.seated || !(aspect > 0) || !isFinite(aspect)) return 1;
  const rig = typeof cameraRig !== 'undefined' ? cameraRig : null;
  const tanV = Math.tan((rig ? rig.firstPersonFov(aspect) : 1.1) / 2), tanH = tanV * aspect;
  const eyeY = rig ? rig.EYE : 1.7, pitch = rig ? rig.pitch : 0;
  const lookX = Math.sin(kid.face), lookZ = Math.cos(kid.face);
  let best = 1;
  for (const p of items) {
    if (p.type !== 'photo' || !portalHung(p)) continue;
    const dx = p.x - kid.x, D = kid.z - PORTAL_GLASS_Z;
    if (Math.abs(dx) >= ZOOM_REACH || !(D > 0.5)) continue;
    const facing = (lookX * dx - lookZ * D) / Math.hypot(dx, D);
    const weight = zoomRamp(ZOOM_REACH, 1.45, Math.abs(dx)) * zoomRamp(0.8, 0.93, facing)
      * zoomRamp(GZ + 5.7, GZ + 4.95, kid.z) * zoomRamp(0.62, 0.38, Math.abs(pitch - Math.atan2(PORTAL_Y - eyeY, D)));
    if (!(weight > 0)) continue;
    const [w, h] = fit(p, 3, 2.3);
    const want = Math.max(0.55, Math.min(1, Math.max(w / 2 / D / tanH, h / 2 / D / tanV) / ZOOM_FILL));
    best = Math.min(best, 1 - (1 - want) * weight);
  }
  return best;
}

// Finds what the kid is standing at and returns the message for the bottom of
// the screen, or null in the game room.
function galleryPrompt() {
  const inside = kid.x > WALL;
  buttons.hidden = !inside || remoteMode;  // the host's albums are read-only
  // In the hallway you add doors; inside a room you can remove that one.
  for (const b of buttons.children) b.hidden = (b.id === 'removeDoor') !== inRoom();
  // ✨ 3D 样片: in the hallway it makes a demo door, inside an album it adds one frame.
  if (demoButton) demoButton.hidden = remoteMode || typeof housePhotoDepth === 'undefined';
  const album = inRoom() ? albums[place] : null;
  musicButton.hidden = !album?.music;
  pickMusicButton.hidden = !album || remoteMode;
  focus = null;
  if (inside) {
    for (const it of items) {
      const close = standingAt(it);
      if (close && inSight(it.x, it.type === 'easel' ? EASEL.z : it.side === 'S' ? SZ : GZ) && (!focus || Math.abs(kid.x - it.x) < Math.abs(kid.x - focus.x))) focus = it;
    }
  }
  if (!inside) return null;
  if (notice) return notice;
  if (remoteMode) return remotePrompt();
  if (!focus) {
    if (inRoom()) return 'Walk up to a picture. P for a slideshow, ESC for the hallway.';
    return albums.length ? 'Walk up into a door to open its story.'
      : 'Go to the 📁 easel to hang your own photos';
  }
  if (focus.type === 'lift') return liftPrompt();
  if (focus.type === 'easel') return 'Press ENTER to add a photo folder';
  if (focus.type === 'story') return 'Press ENTER to read the story';
  if (focus.type === 'photo') {
    const verb = focus.video ? 'play' : 'look at';
    const a = albums[place];
    let words = captionOf(a, a.photos[focus.i]);
    if (words.length > 40) words = words.slice(0, 39) + '…';
    const star = onWall(a, a.photos[focus.i]) ? '★ on the wall' : 'F ★';
    const action = `ENTER to ${verb} ${focus.i + 1} of ${a.photos.length}, C to write words, ${star}`;
    const deep = focus.portal ? '🌀 真 3D 魔法窗 · 左右上下走动透过画框往里看  ·  ' : focus.depth ? '✨ 3D · 左右走动看纵深  ·  ' : '';
    return words ? `${deep}“${words}”  ·  ${action}` : deep + action;
  }
  if (focus.to === null) return 'Press ENTER to add a photo folder';
  return focus.to < 0 ? 'Walk up to go back to the hallway' : `Walk up to enter: ${focus.title}`;
}

const liftPrompt = () =>
  `✦ 星光观景浮梯 · 按 E / 点击直达任意章节（当前 第 ${page + 1} / ${focus.pages} 章）`;

function remotePrompt() {
  if (!focus) {
    if (inRoom()) return '房主的相册（只读）· 走到照片前按 Enter · P 放映';
    return albums.length ? '走进一扇门，看看房主的相册（只读）' : '正在接收房主的相册…（只读）';
  }
  if (focus.type === 'lift') return liftPrompt();
  if (focus.type === 'story') return '按 Enter 阅读相册故事（房主相册只读）';
  if (focus.type === 'photo') {
    const a = albums[place], p = a && a.photos[focus.i];
    let words = p ? captionOf(a, p) : '';
    if (words.length > 40) words = words.slice(0, 39) + '…';
    const dTag = p && portalOf(p.portal) ? '🌀 3D 魔法窗封面（真 3D 仅房主本机可看）  ·  ' : p && depthOf(p.depth) ? '✨ 3D · 左右走动看纵深  ·  ' : '';
    const action = dTag + '按 Enter 查看大图（房主相册只读）';
    return words ? `“${words}”  ·  ${action}` : action;
  }
  return focus.to < 0 ? 'Walk up to go back to the hallway' : `Walk up to enter: ${focus.title}`;
}

function galleryEnter() {
  if (!focus || switching) return;
  if (focus.type === 'lift') { openLiftSelector(); return; }
  if (remoteMode && (focus.type === 'easel' || focus.to === null)) return;
  if (focus.type === 'easel' || focus.to === null) folderInput.click();
  else if (focus.type === 'door') go(focus.to, focus.page);
  else if (focus.type === 'story') readStory();
  else show(focus.i);
}

function galleryEscape() {
  if (inRoom()) go(-1, 0);
}

// Keys that only mean something inside a room. Returns true if the key was used.
function galleryKey(e) {
  if (!inRoom() || switching || e.metaKey || e.ctrlKey) return false;
  if (e.code === 'KeyE' && focus?.type === 'lift') {
    e.preventDefault();
    if (!e.repeat) openLiftSelector();
    return true;
  }
  if (e.code === 'KeyP') {
    startSlides(focus && focus.type === 'photo' ? focus.i : 0);
    return true;
  }
  if (e.code === 'KeyC' && focus && focus.type === 'photo') {
    writeCaption(focus.i);
    return true;
  }
  if (e.code === 'KeyF' && focus && focus.type === 'photo' && !e.repeat) {
    toggleWall(focus.i);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- big view

const viewer = document.getElementById('viewer');
const bigImage = document.getElementById('big');
const storyText = document.getElementById('story');
const clip = document.getElementById('clip');
const caption = document.getElementById('caption');
const words = document.getElementById('words');
const buttons = document.getElementById('photoButtons');
const demoButton = document.getElementById('demo3d');

let sliding = false, slideTimer = 0;

function show(i) {
  clearTimeout(slideTimer);
  memoryView = null;
  const list = albums[place].photos;
  shown = (i + list.length) % list.length;
  const item = list[shown];
  stopClip();
  releasePhoto();
  if (item._remote) {
    // A host photo: never play or decode a missing blob; videos show their poster only.
    storyText.hidden = true;
    clip.loop = !sliding;
    showRemoteImage(item);
    if (sliding) slideTimer = setTimeout(nextSlide, SLIDE_SECONDS * 1000);
    showLine();
    showWords();
    viewer.hidden = false;
    viewerActions.refresh();
    clearKeys();
    updateMusic();
    return;
  }
  bigImage.hidden = !!item.video;
  clip.hidden = !item.video;
  storyText.hidden = true;
  clip.loop = !sliding;                  // in a slideshow a video plays once, then goes on
  if (item.video) {
    const url = URL.createObjectURL(item.blob);
    clip.src = url;
    clip.play().catch(() => {             // the play button is there if this fails
      if (sliding && clip.getAttribute('src')===url) slideTimer = setTimeout(nextSlide, SLIDE_SECONDS * 1000);
    });
  } else {
    if (portalOf(item.portal) && isPortalBlob(item.blob)) showPortal(item);
    else if (depthOf(item.depth)) setBigImage(item.blob, item.depth);
    else bigImage.src = URL.createObjectURL(item.blob);
    if (sliding) slideTimer = setTimeout(nextSlide, SLIDE_SECONDS * 1000);
  }
  showLine();
  showWords();
  viewer.hidden = false;
  viewerActions.refresh();
  clearKeys();
  updateMusic();
  nudgeHostView(place, shown);
}

// The line under a host photo seen by a guest: read-only keys only.
function remoteLine() {
  const viewed = viewedPhoto();
  if (!viewed) return;
  const { album, photo } = viewed;
  const loading = !photo.blob && !photo.thumb ? '加载中…  ·  ' : '';
  const video = photo.video ? '🎬 视频仅在房主本机播放（房主可在影院用共享电视一起看）  ·  '
    : portalOf(photo.portal) ? '🌀 3D 魔法窗封面（真 3D 仅房主本机可看）  ·  ' : '';
  const star = photo.star ? '★  ' : '';
  if (memoryView) {
    caption.textContent = `${star}${album.name} · ${photo.name}   —   ${loading}${video}房主的精选回忆 · Esc 关闭`;
    return;
  }
  const list = album.photos;
  const help = sliding ? 'Slideshow  —  any key to stop' : '← → 浏览 · P 放映 · Esc 关闭（房主相册只读）';
  caption.textContent = `${star}${shown + 1} / ${list.length}  ·  ${photo.name}   —   ${loading}${video}${help}`;
}

// The line under a big photo: where we are, the ★, and the keys.
function showLine() {
  if (remoteMode) { remoteLine(); return; }
  const album = albums[place], list = album.photos, item = list[shown];
  const star = onWall(album, item) ? '★ on the 回忆馆 wall (F to take down)' : 'F ★ for the 回忆馆 wall';
  let help = item.video ? `SPACE to pause, ← → to browse, P slideshow, C words, ${star}, Esc to close`
    : `← → to browse, P slideshow, C words, ${star}, Esc to close`;
  if (sliding) help = 'Slideshow  —  any key to stop';
  caption.textContent = `${shown + 1} / ${list.length}  ·  ${item.name}   —   ${help}`;
}

function showWords() {
  const viewed = shown >= 0 && storyText.hidden ? viewedPhoto() : null;
  const text = viewed ? captionOf(viewed.album, viewed.photo) : '';
  words.textContent = text;
  words.hidden = !text;
}

const nextSlide = () => { if (sliding) show(shown + 1); };
clip.addEventListener('ended', () => { if (!clip.hidden && clip.ended) nextSlide(); });

function startSlides(from) {
  if (!albums[place].photos.length) return;
  sliding = true;
  show(from);
}

function stopSlides() {
  if (!sliding) return;
  sliding = false;
  clearTimeout(slideTimer);
  clip.loop = true;
  viewerActions.refresh();
  if (shown >= 0) caption.textContent = caption.textContent.replace(/Slideshow .*$/, 'Slideshow stopped. ← → to browse, Esc to close');
}

// Type your own words for a photo. They are kept in this browser, and adding
// the folder again does not lose them. Empty words mean no caption at all.
async function writeCaption(i) {
  if (switching || remoteMode) return;
  stopSlides();
  const album = albums[place], photo = album.photos[i];
  const text = prompt(`Words for ${photo.name}:`, captionOf(album, photo));
  clearKeys();
  if (text === null) return;             // Cancel: nothing changes
  switching = true;
  try {
    const typed = { ...album.typed, [photo.name]: text.trim().slice(0, 200) };
    await commitAlbums(albums.map(a => a === album ? { ...a, typed } : a));
    if (shown >= 0) showWords();
  } catch { alert('Caption could not be saved. Previous words kept.'); }
  finally { switching = false; }
}

// The interactive 3D lightbox for a portal photo: the cover shows at once, the real scene
// replaces it as soon as it is on the GPU. releasePhoto() closes it and frees its context.
let portalViewer = null, portalBox = null;
function showPortal(item) {
  if (item.thumb) bigImage.src = URL.createObjectURL(item.thumb);
  if (typeof housePhotoPortal === 'undefined' || typeof housePhotoPortal.openPortalViewer !== 'function') return;
  if (!portalBox) {
    portalBox = document.createElement('div');
    portalBox.id = 'portal3d';
    portalBox.hidden = true;
    portalBox.addEventListener('click', e => e.stopPropagation());
    viewer.insertBefore(portalBox, bigImage);
  }
  const aspect = portalAspectOf(item.portalAspect) || 1.5;
  portalBox.style.cssText = `position:relative;flex:0 1 auto;min-height:0;max-width:92vw;max-height:76vh;width:min(92vw, ${(76 * aspect).toFixed(1)}vh);aspect-ratio:${aspect};` +
    'border-radius:8px;overflow:hidden;background:#0f0d14;box-shadow:0 16px 48px rgba(19,10,6,.48)';
  const view = housePhotoPortal.openPortalViewer(portalBox, item.blob, { reduced: typeof reducedMotion === 'function' && reducedMotion() });
  portalViewer = view;
  view.ready.then(ok => {
    if (!ok || portalViewer !== view || view.closed) return;
    portalBox.hidden = false;
    bigImage.hidden = true;
  }).catch(error => { console.warn('3D portal viewer unavailable, showing the cover', error); });
}
function closePortalViewer() {
  if (portalViewer) { try { portalViewer.close(); } catch {} portalViewer = null; }
  if (portalBox) portalBox.hidden = true;
}

function releasePhoto() {
  closePortalViewer();
  bigToken++;                            // a 3D crop still on its way is dropped
  const url=bigImage.getAttribute('src');
  if (url) URL.revokeObjectURL(url);
  bigImage.removeAttribute('src');
}
let bigToken = 0;

function stopClip() {
  if (!clip.getAttribute('src')) return;
  clip.pause();
  URL.revokeObjectURL(clip.src);
  clip.removeAttribute('src');
  clip.load();
}

function readStory() {
  stopSlides();
  releasePhoto();
  shown = 0;
  stopClip();
  clip.hidden = true;
  storyText.textContent = albums[place].story;
  storyText.hidden = false;
  bigImage.hidden = true;
  words.hidden = true;
  caption.textContent = 'Esc to close';
  viewer.hidden = false;
  viewerActions.refresh();
  clearKeys();
}

function hide() {
  stopSlides();
  stopClip();
  releasePhoto();
  words.textContent = caption.textContent = storyText.textContent = '';
  words.hidden = storyText.hidden = clip.hidden = bigImage.hidden = true;
  shown = -1;
  memoryView = null;
  viewer.hidden = true;
  viewerActions.refresh();
  updateMusic();
}

function viewerKey(e) {
  if(e.code==='Tab') {
    // Limit Tab to the open viewer. Enter and Space activate the focused button.
    const controls=[...viewer.querySelectorAll('video:not([hidden]),button:not([hidden]):not(:disabled)')];
    if(controls.length) {
      e.preventDefault();
      const i=controls.indexOf(document.activeElement);
      controls[i<0?(e.shiftKey?controls.length-1:0):(i+(e.shiftKey?-1:1)+controls.length)%controls.length].focus();
    }
    return;
  }
  if(e.target?.closest?.('.viewer-actions button') && ['Enter','Space'].includes(e.code)) return;
  e.preventDefault();
  if (memoryView) {                      // a single 回忆馆 photo: nothing to browse or edit
    if (['Escape', 'Enter', 'Space'].includes(e.code) && !e.repeat) hide();
    return;
  }
  if (sliding) {                         // any key stops the slideshow
    stopSlides();
    if (e.code === 'Escape') hide();
    return;
  }
  if (e.metaKey || e.ctrlKey) return;
  if (e.code === 'KeyP' && storyText.hidden && !e.repeat) { sliding = true; show(shown); return; }
  if (e.code === 'KeyC' && storyText.hidden && !e.repeat) { writeCaption(shown); return; }
  if (e.code === 'KeyF' && storyText.hidden && !e.repeat) { toggleWall(shown); return; }
  const step = { ArrowRight: 1, KeyD: 1, ArrowLeft: -1, KeyA: -1 }[e.code];
  if (step && storyText.hidden) show(shown + step);
  else if (e.code === 'Space' && !clip.hidden) {
    if (!e.repeat) clip.paused ? clip.play() : clip.pause();
  }
  else if (['Escape', 'Enter', 'Space'].includes(e.code) && !e.repeat) hide();
}

viewer.addEventListener('click', hide);
words.addEventListener('click', e => e.stopPropagation());
clip.addEventListener('click', e => e.stopPropagation());   // for the video's own buttons

// ---------------------------------------------------------------- music

// A room plays the song from its folder, softly and over and over. It is quiet
// in the hallway and while a video plays. The on/off choice is kept for next time.
const music = new Audio();
// An album's song and the hall's BGM never play over each other (this element is not in the document).
music.addEventListener?.('play', () => { if (typeof houseStereo !== 'undefined') houseStereo.pauseLocal?.(); });
music.loop = true;
music.volume = 0.35;
const musicButton = document.getElementById('musicButton');
const pickMusicButton = document.getElementById('pickMusic');
const musicInput = document.getElementById('musicInput');
let musicOn = true, song = null, songUrl = '', playBlocked = false, musicYielded = false;
// stereo.js, when another source starts: true when there was an album song to silence.
if (typeof window !== 'undefined') window.houseStopWelcomeBgm = () => {
  if (!song || typeof music === 'undefined' || music.paused !== false) return false;
  musicYielded = true;
  music.pause();
  return true;
};
let musicRequest = 0;
try { musicOn = localStorage.getItem('gameroom-music') !== 'off'; } catch { /* keep it on */ }

function updateMusic() {
  const album = inRoom() ? albums[place] : null;
  const wanted = album?.music || null;
  const request = ++musicRequest;
  if (wanted !== song) {                 // a different room: change the song
    music.pause();
    if (songUrl) URL.revokeObjectURL(songUrl);
    song = wanted;
    playBlocked = false;
    musicYielded = false;
    songUrl = song ? URL.createObjectURL(song) : '';
    if (song) music.src = songUrl; else music.removeAttribute('src');
  }
  pickMusicButton.textContent = song ? '♪ 换歌' : '♪ 选音乐';
  musicButton.hidden = !song;
  const videoPlaying = !viewer.hidden && !clip.hidden;
  // The album's song never barges in on music the player put on; its own button does (toggleMusic).
  const outranked = musicOutranked();
  musicButton.textContent = musicOn ? (playBlocked || outranked ? '♪ 播放音乐' : '♪ Music: on') : '♪ Music: off';
  if (song && musicOn && !videoPlaying && !outranked) {
    // Some browsers (Safari) only start sound right after a click.
    music.play().then(() => {
      if (request !== musicRequest) return;
      playBlocked = false;
      musicButton.textContent = '♪ Music: on';
    }).catch(error => {
      if (request !== musicRequest) return;
      playBlocked = true;
      musicButton.textContent = '♪ 播放音乐';
      say(error.name === 'NotSupportedError' ? '此浏览器无法播放这首歌。' : '点击 ♪ 播放音乐，即可听到相册音乐。', 6000);
    });
  } else music.pause();
}

const musicOutranked = () => musicYielded || (typeof window !== 'undefined' && !!window.houseStereo?.externalSounding?.());
function toggleMusic() {
  const claim = musicOn && !!song && musicOutranked();      // "play this one": the others stop
  if (claim || (!musicOn && song)) { window.houseStereo?.arbitrateAudio?.('bgm'); musicYielded = false; }
  musicOn = playBlocked || claim || !musicOn;
  playBlocked = false;
  try { localStorage.setItem('gameroom-music', musicOn ? 'on' : 'off'); } catch { /* only for now */ }
  updateMusic();
}

let musicTarget = null;
function pickAlbumMusic() {
  if (!inRoom() || switching || remoteMode) return;
  musicTarget = albums[place];
  musicInput.value = '';
  musicInput.click();
}

musicInput.addEventListener('change', async () => {
  const file = musicInput.files[0], album = musicTarget;
  musicInput.value = '';
  musicTarget = null;
  if (!file || !album || !albums.includes(album) || switching || remoteMode) return;
  switching = true;
  try {
    const track = await readMusic(file);
    if (!track?.size) {
      say('请选择有效的音频文件（最大 30 MB）。', 6000);
      return;
    }
    await commitAlbums(albums.map(a => a === album ? { ...a, music: track } : a));
    updateMusic();
  } catch {
    say('无法保存相册音乐。', 6000);
  } finally { switching = false; }
});

// ---------------------------------------------------------------- loading

// Shrink a picture so that its longer side is at most `max` pixels.
async function shrink(source, max) {
  const bmp = await createImageBitmap(source);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c;
}

const jpeg = (canvas_, quality) => new Promise(ok => canvas_.toBlob(ok, 'image/jpeg', quality));

// A still from near the start of a video, to hang on the wall.
async function poster(blob) {
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  const url = URL.createObjectURL(blob);
  const wait = event => new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error('video timed out')), 20000);
    video.addEventListener(event, () => { clearTimeout(timer); ok(); }, { once: true });
    video.addEventListener('error', () => { clearTimeout(timer); fail(new Error('video unreadable')); }, { once: true });
  });
  try {
    const loaded = wait('loadeddata');
    video.src = url;
    await loaded;
    if (!video.videoWidth) throw new Error('video has no picture');
    const seeked = wait('seeked');
    video.currentTime = Math.min(0.5, (video.duration || 1) / 2);
    await seeked;
    const c = document.createElement('canvas');
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0);
    return c;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

// A 3D depth photo (photo-depth.js), recognised by its NAME only:
//   *.rgbd.png / *_rgbd.png / *_depth.png   RGBA, alpha = depth  -> packed here
//   *_3d_tb.jpg / *_3d_lr.jpg / *_3d.jpg     already packed colour + depth halves
// Returns null for every ordinary photo (and for an "RGBA" file whose alpha holds no depth),
// which then takes the unchanged path below.
async function prepareDepth(file) {
  const kind = typeof housePhotoDepth !== 'undefined' ? housePhotoDepth.detectName(file.name) : null;
  if (!kind) return null;
  let full, depth;
  if (kind === 'rgba') {
    try { ({ canvas: full, depth } = await housePhotoDepth.unpackRgbaToRgbd(file, 2048)); }
    catch (error) { console.warn(file.name, 'no depth inside, hung as a plain photo', error); return null; }
  } else {
    const bmp = await createImageBitmap(file);
    try {
      depth = kind === 'auto' ? housePhotoDepth.guessLayout(bmp.width, bmp.height) : kind;
      full = housePhotoDepth.shrinkPacked(bmp, depth, 2048).canvas;
    } finally { if (bmp && bmp.close) bmp.close(); }
  }
  const blob = await jpeg(full, 0.92);
  const thumb = await jpeg(housePhotoDepth.shrinkPacked(full, depth, 1024).canvas, 0.92);
  return { name: file.name, video: false, blob, thumb, depth };
}

// Turn one file into something that can hang on a wall.
async function prepare(file) {
  const deep = await prepareDepth(file);
  if (deep) return deep;
  if (PORTALS.test(file.name)) return preparePortal(file);
  const isVideo = VIDEOS.test(file.name);
  let source, blob;
  if (isVideo) {
    if (file.size > MAX_VIDEO_MB * 1e6) throw new Error('video too big');
    // iPhone .mov and .mp4 are alike inside; this name lets the browser play both.
    blob = new Blob([file], { type: 'video/mp4' });
    source = await poster(blob);
  } else if (/\.hei[cf]$/i.test(file.name)) {
    // Safari reads HEIC by itself; other browsers need heic.js.
    source = await createImageBitmap(file).catch(() => decodeHeic(file));
  } else source = file;
  const full = await shrink(source, 1600);
  if (!isVideo) blob = await jpeg(full, 0.87);
  return { name: file.name, video: isVideo, blob, thumb: await jpeg(await shrink(full, WALL_PHOTO_SIZE), 0.92) };
}

// A 3D point cloud / Gaussian splat (.ply / .spz): an H3D1 scene plus its 2D cover.
async function preparePortal(file) {
  if (typeof housePhotoPortal === 'undefined') throw new Error('3D photos need photo-portal.js');
  if (file.size > MAX_PORTAL_MB * 1e6) throw new Error('3D file too big');
  if (file.size > 100e6 && typeof say === 'function') {
    say(`正在读取大型 3D 文件（${Math.round(file.size / 1e6)} MB），请稍候… Reading a large 3D file, please wait…`);
  }
  const p =await housePhotoPortal.importFile(file);
  if (!portalOf(p.portal) || !isPortalBlob(p.blob) || !p.thumb) throw new Error('3D import failed');
  return { name: file.name, video: false, blob: p.blob, thumb: p.thumb, portal: p.portal, portalAspect: portalAspectOf(p.portalAspect) || 1.5 };
}

// When was it taken? Cameras and phones write the date inside the file.
async function takenAt(file) {
  if (VIDEOS.test(file.name)) {
    // The "mvhd" box counts seconds from 1904; it is near one end of the file.
    for (const piece of [file.slice(0, 262144), file.slice(-262144)]) {
      const bytes = new Uint8Array(await piece.arrayBuffer());
      const at = bytes.findIndex((b, i) => b === 109 && bytes[i + 1] === 118 &&
        bytes[i + 2] === 104 && bytes[i + 3] === 100);
      if (at >= 0 && bytes[at + 4] === 0) {
        const seconds = new DataView(bytes.buffer).getUint32(at + 8);
        if (seconds) return (seconds - 2082844800) * 1000;
      }
    }
    return file.lastModified;
  }
  let head = await file.slice(0, 131072).text();
  if (/\.hei[cf]$/i.test(file.name)) {
    try {
      head = new TextDecoder().decode(readHeic(await file.arrayBuffer()).exif);
    } catch { /* no camera date: use what the start of the file says */ }
  }
  const dates = head.match(/(19|20)\d\d:\d\d:\d\d \d\d:\d\d:\d\d/g);
  if (dates) {
    const time = Date.parse(dates.sort()[0].replace(':', '-').replace(':', '-').replace(' ', 'T'));
    if (time) return time;
  }
  return file.lastModified;
}

function database() {
  return new Promise((ok, fail) => {
    const req = indexedDB.open('gameroom-photos', 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      // The first version kept one long list of copies; folders replace it.
      if (db.objectStoreNames.contains('photos')) db.deleteObjectStore('photos');
      db.createObjectStore('albums', { autoIncrement: true });
    };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
}

// Run one transaction and wait until it is finished.
async function store(mode, work) {
  const db = await database();
  return new Promise((ok, fail) => {
    const tx = db.transaction('albums', mode);
    let result;
    try { result = work(tx.objectStore('albums')); }
    catch (error) { tx.abort(); db.close(); fail(error); return; }
    tx.oncomplete = () => { db.close(); ok(result && result.result); };
    tx.onerror = tx.onabort = () => { db.close(); fail(tx.error); };
  });
}

// Existing doors have numeric keys. New ones use their unique names.
const doorKeys = new Map();
let galleryLoaded = false;
async function commitAlbums(next) {
  if (remoteMode) throw new Error('guest_read_only');   // a guest never writes the host's albums
  if (!galleryLoaded) {
    // `next` was worked out before the saved doors were known. Writing it could delete them, so
    // callers load first; one that did not may only write when there was nothing to lose.
    await ensureGalleryLoaded();
    if (remoteMode) throw new Error('guest_read_only');
    if (!galleryLoaded || albums.length) throw Error('Gallery unavailable');
  }
  const opGen = remoteGen;
  const snapshot = albums.slice();
  const remaining = new Set(next.map(a => a.name));
  await store('readwrite', s => {
    if (remoteMode || opGen !== remoteGen) throw new Error('guest_read_only');
    for (const old of snapshot) if (!remaining.has(old.name)) s.delete(doorKeys.get(old.name));
    for (const a of next) if (!snapshot.includes(a)) s.put(a, doorKeys.get(a.name) ?? a.name);
  });
  for (const a of next) if (!doorKeys.has(a.name)) doorKeys.set(a.name, a.name);
  if (remoteMode || opGen !== remoteGen) {
    if (localStash) localStash.albums = next;
    return;
  }
  albums = next;
  photoSyncApi()?.onHostAlbumsChanged?.();   // guests get a fresh manifest
}

let noticeTimer = 0;
function say(text, ms) {
  clearTimeout(noticeTimer);
  notice = text;
  if (ms) noticeTimer = setTimeout(() => { notice = ''; }, ms);
}

// Sort the chosen files into albums: one for each folder inside the chosen one.
function group(fileList) {
  const groups = new Map();
  for (const file of fileList) {
    const parts = file.webkitRelativePath ? file.webkitRelativePath.split('/') : [];
    if (file.name.startsWith('.') || parts.some(p => p.startsWith('.'))) continue;
    const isStory = /^story\.txt$/i.test(file.name);
    const isCaptions = /^captions\.txt$/i.test(file.name);
    const isMusic = MUSIC.test(file.name);
    if (!isStory && !isCaptions && !isMusic && !IMAGES.test(file.name) && !VIDEOS.test(file.name) && !PORTALS.test(file.name)) continue;
    // parts: chosen folder / album / ... / file
    const name = parts.length > 2 ? parts[1] : parts[0] || 'Picked photos';
    if (!groups.has(name)) groups.set(name, { name, files: [], story: null, captions: null, music: null });
    const g = groups.get(name);
    if (isStory) g.story = file;
    else if (isCaptions) g.captions = file;
    else if (isMusic) { if (!g.music || file.name < g.music.name) g.music = file; }  // first by name
    else g.files.push(file);
  }
  return [...groups.values()].filter(g => g.files.length)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

// captions.txt has one line per photo:   IMG_1234.HEIC: Our first beach day
// The name may leave out the ending (IMG_1234: ...). Lines starting with # are notes.
async function readCaptions(file) {
  const found = new Map();
  if (!file) return found;
  for (const line of (await file.text()).split(/\r?\n/)) {
    const m = line.match(/^\s*([^#:：][^:：]*?)\s*[:：]\s*(.+?)\s*$/);
    if (m) found.set(m[1].toLowerCase(), m[2].slice(0, 200));
  }
  return found;
}

function captionFor(found, fileName) {
  const name = fileName.toLowerCase();
  return found.get(name) ?? found.get(name.replace(/\.[^.]*$/, '')) ?? '';
}

async function readMusic(file) {
  if (!file) return null;
  if (file.size > MAX_MUSIC_MB * 1e6) { console.warn(file.name, 'music too big'); return null; }
  const type = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac' }[
    file.name.split('.').pop().toLowerCase()];
  if (!type && !/^audio\//i.test(file.type)) return null;
  return new Blob([file], { type: type || file.type });
}

// New folders are added to the doors already there. A folder with the same name
// refreshes its door; single picked photos are added to what is behind it.
// Before a folder is added again: a ★ moves to the new copy of a photo only if
// the stored bytes are exactly the same. An edited or different photo with the
// same name and date stays off the wall (private) until the user stars it again.
// Returns how many stars were not carried over.
async function carryStars(added, picked) {
  let dropped = 0;
  for (const album of added) {
    const old = albums.find(a => a.name === album.name);
    if (!old) continue;
    const wall = {};
    for (const before of old.photos) {
      if (!onWall(old, before)) continue;
      const after = album.photos.find(p => p.name === before.name);
      if (!after) {                      // not in the new files
        if (picked) wall[before.name] = old.wall[before.name];   // the old photo stays, so its star does
        continue;
      }
      if (await sameBytes(before, after)) wall[after.name] = after.taken ?? null;
      else dropped++;
    }
    album.wall = wall;
  }
  return dropped;
}

// Compare two stored photos byte by byte, a few MB at a time (a video can be big).
async function sameBytes(a, b) {
  try {
    // The full media is stable across changes to thumbnail size and quality.
    const x = a.blob, y = b.blob;
    if (!x || !y || x.size !== y.size) return false;
    const STEP = 4 * 1024 * 1024;
    for (let at = 0; at < x.size; at += STEP) {
      const [p, q] = await Promise.all([x.slice(at, at + STEP).arrayBuffer(), y.slice(at, at + STEP).arrayBuffer()]);
      const u = new Uint8Array(p), v = new Uint8Array(q);
      for (let i = 0; i < u.length; i++) if (u[i] !== v[i]) return false;
    }
    return true;
  } catch { return false; }             // cannot tell: keep it private
}

function merge(added, picked) {
  const byName = new Map(albums.map(a => [a.name, a]));
  for (const album of added) {
    const old = byName.get(album.name);
    if (old) {
      album.typed = { ...old.typed, ...album.typed };
      if (!album.music) album.music = old.music;
    }
    if (old && picked) {
      const fresh = new Set(album.photos.map(p => p.name));
      album.photos = [...old.photos.filter(p => !fresh.has(p.name)), ...album.photos]
        .sort((a, b) => a.taken - b.taken);
      album.story = old.story;
      album.music = old.music;
    }
    byName.set(album.name, album);
  }
  return [...byName.values()]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

async function choose(fileList, picked) {
  if (switching) return;
  const groups = group(fileList);
  if (!groups.length) { say('No pictures found there.', 5000); return; }
  if (!await galleryReadyToEdit()) return;
  switching = true;
  const next = [];
  let skipped = 0, left = 0, count = 0;
  const names = new Set(albums.map(a => a.name));
  try {
    for (const g of groups) {
      if (!names.has(g.name) && names.size >= MAX_ALBUMS) { left++; continue; }
      const found = await readCaptions(g.captions);
      const dated = await Promise.all(g.files.map(async f => [await takenAt(f), f]));
      dated.sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name, undefined, { numeric: true }));
      const photos = [];
      let done = 0;

      for (const [taken, file] of dated.reverse()) {

        say(`Hanging “${g.name}”… ${++done}`);
        try {
          photos.push({ taken, caption: captionFor(found, file.name), ...await prepare(file) });
        } catch (err) {
          console.warn(file.name, err);
          skipped++;
        }
      }
      photos.reverse();                  // ...but they hang oldest first.
      if (!photos.length) continue;
      const story = g.story ? (await g.story.text()).trim().slice(0, 2000) : '';
      names.add(g.name);
      next.push({ name: g.name, story, music: await readMusic(g.music), typed: {}, wall: {}, photos });
      count += photos.length;
    }
    if (!next.length) {
      say(left ? `All ${MAX_ALBUMS} doors are taken. Remove one first.`
        : `None of those ${skipped} files could be read.`, 8000);
      return;
    }
    const overlaps = next.filter(a => albums.some(b => b.name === a.name));
    if (overlaps.length && !confirm((picked ? '同名照片会被替换。' : '将更新以下相册。新文件夹中缺失或无法读取的照片将从展厅移除，原文件不变。') +
      '\n' + overlaps.map(a => a.name).join('、') + '\n无法读取的文件 ' + skipped + '，继续吗？')) {
      say('已取消更新，保留原有相册。', 4000);
      return;
    }
    let unstarred = 0;
    try { unstarred = await carryStars(next, picked); await commitAlbums(merge(next, picked)); }
    catch { say('Could not save. Previous albums kept. Check browser storage.', 8000); return; }
    let text = `Hung ${plural(count)} behind ${next.length} door${next.length > 1 ? 's' : ''}.`;
    if (unstarred) text += ` ${unstarred} changed photo${unstarred > 1 ? 's were' : ' was'} taken off the 回忆馆 wall; press F to star again.`;
    if (skipped) text += ` ${skipped} could not be read.`;
    if (left) text += ` ${left} folders did not fit.`;

    await arrange(-1, 0);
    say(text, 7000);
  } catch (err) {
    console.error(err);
    say('Something went wrong while reading that folder.', 6000);
  } finally {
    switching = false;
  }
}

async function removeDoor() {
  if (switching || !inRoom() || remoteMode) return;
  if (!await galleryReadyToEdit() || !inRoom()) return;
  const { name } = albums[place];
  if (!confirm(`Remove the door “${name}”? Your own files are not touched.`)) return;
  switching = true;
  try { await commitAlbums(albums.filter(a => a.name !== name)); }
  catch { say('Removal failed. Doors kept.', 5000); return; }
  finally { switching = false; }
  if (typeof housePhotoPortal !== 'undefined' && housePhotoPortal.disposeCache) housePhotoPortal.disposeCache(gl);
  await go(-1, 0);
  say(`Removed “${name}”.`, 4000);
}

async function takeDown() {
  if (switching || remoteMode) return;
  if (!await galleryReadyToEdit() || !albums.length) return;
  if (!confirm('Remove every door? Your own files are not touched.')) return;
  switching = true;
  try { await commitAlbums([]); }
  catch { say('Removal failed. Doors kept.', 5000); return; }
  finally { switching = false; }
  if (typeof housePhotoPortal !== 'undefined' && housePhotoPortal.disposeCache) housePhotoPortal.disposeCache(gl);
  await arrange(-1, 0);
  say('All pictures taken down. Your files are untouched.', 5000);
}

// ✨ 3D 样片: one painted storybook 3D photo, so the parallax frame can be tried at once.
// Inside an album it is added to that album; in the hallway it goes behind a 3D 空间相框 door.
const DEMO_ALBUM = '3D 空间相框';
async function addDemo3d() {
  if (switching || remoteMode || typeof housePhotoDepth === 'undefined') return;
  if (!await galleryReadyToEdit()) return;
  const inside = inRoom();
  const album = inside ? albums[place] : albums.find(a => a.name === DEMO_ALBUM);
  if (!album && albums.length >= MAX_ALBUMS) { say(`All ${MAX_ALBUMS} doors are taken. Remove one first.`, 6000); return; }
  switching = true;
  let target = -1, index = -1;
  try {
    say('正在绘制 3D 样片…');
    const demo = await housePhotoDepth.makeDemoPhoto();
    const used = new Set((album ? album.photos : []).map(p => p.name));
    let name = '3D 样片.jpg';
    for (let k = 2; used.has(name); k++) name = `3D 样片 ${k}.jpg`;
    const photo = { name, taken: Date.now(), caption: '小屋、橘猫和远山 · 一张会动的立体画', video: false,
      blob: demo.blob, thumb: demo.thumb, depth: demo.depth };
    const next = album ? albums.map(a => a === album ? { ...a, photos: [...a.photos, photo] } : a)
      : [...albums, { name: DEMO_ALBUM, story: '', music: null, typed: {}, wall: {}, photos: [photo] }]
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    await commitAlbums(next);
    if (remoteMode) return;
    target = inside ? place : albums.findIndex(a => a.name === DEMO_ALBUM);
    index = target >= 0 ? (albums[target]?.photos?.findIndex(p => p === photo) ?? -1) : -1;
  } catch (error) {
    console.warn(error);
    say('3D 样片未能生成或保存。', 6000);
    return;
  } finally { switching = false; }
  if (target < 0 || remoteMode) return;
  await go(target, Math.max(0, Math.floor(index / PER_PAGE)), { refresh: true });
  const it = items.find(x => x.type === 'photo' && x.i === index);
  if (it) {
    // A portal photo is looked at from its viewing runner, behind the balustrade.
    Object.assign(kid, { x: it.x, z: portalHung(it) ? RAIL_STAND + 0.35 : GZ + 2.6, face: Math.PI, moving: false });
    if (typeof cameraRig !== 'undefined') { cameraRig.setYaw(0); cameraRig.resetHistory(); }
  }
  say('✨ 3D 样片挂好了：左右走动或转动视角，看看画里的纵深！', 8000);
}

function picker(folder) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  if (folder) input.webkitdirectory = true;
  else input.accept = 'image/*,video/*,.heic,.heif,.ply,.spz';
  input.hidden = true;
  input.id = folder ? 'folderInput' : 'filesInput';
  input.addEventListener('change', async () => {
    if (remoteMode) { input.value = ''; return; }   // guests cannot add folders
    try { await choose(input.files, !folder); }
    finally { input.value = ''; }                   // so the same folder can be chosen again
  });
  document.body.appendChild(input);
  return input;
}

const folderInput = picker(true), filesInput = picker(false);
// These buttons stay in reach over the open Esc menu: pressing one closes it and does its work in the same click.
buttons.addEventListener('click', e => { if (e.target !== buttons) window.houseImmersion?.closeHub?.(); }, true);

for (const [id, action] of [['pickFolder', () => folderInput.click()],
  ['pickFiles', () => filesInput.click()], ['clearPhotos', takeDown], ['removeDoor', removeDoor],
  ['musicButton', toggleMusic], ['pickMusic', pickAlbumMusic], ['demo3d', addDemo3d]]) {
  const button = document.getElementById(id);
  if (!button) continue;
  // Drop focus, so that SPACE or ENTER does not press the button again.
  button.addEventListener('click', () => { button.blur(); clearKeys(); action(); });
}

// The albums from last time are read once, when something first needs them: the house opens
// without touching IndexedDB. Resolves even when reading failed (then galleryLoaded stays false);
// calling again after a failure tries again.
let galleryLoading = null, galleryFailed = false;
function ensureGalleryLoaded() {
  if (galleryLoaded) return Promise.resolve();
  return galleryLoading ||= store('readonly', s => {
    const rows = [], cursor = s.openCursor();
    cursor.onsuccess = () => {
      const at = cursor.result;
      if (!at) return;
      rows.push([at.primaryKey, at.value]);
      at.continue();
    };
    return { result: rows };
  }).then(rows => {
    for (const [key, a] of rows) doorKeys.set(a.name, key);
    const sorted = rows.map(row => row[1])
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    galleryLoaded = true;
    galleryFailed = false;
    if (remoteMode) {
      // Guest joined before IndexedDB finished reading: keep local albums safely in the stash!
      if (localStash) localStash.albums = sorted;
      else localStash = { albums: sorted, place: -1, page: 0 };
    } else albums = sorted;
  }).catch(error => {
    console.warn(error);
    galleryFailed = true;
    say('Gallery unavailable. Reload before editing.', 10000);
  }).finally(() => { galleryLoading = null; });
}
// Awaiting this loads the albums; nothing happens until someone does.
const galleryReady = Object.freeze({
  then(ok, no) { return ensureGalleryLoaded().then(ok, no); },
  catch(no) { return ensureGalleryLoaded().catch(no); },
  finally(fn) { return ensureGalleryLoaded().finally(fn); },
});

// Before an edit: true once the saved doors are known and nothing else is going on.
async function galleryReadyToEdit() {
  if (!galleryLoaded && !remoteMode) await ensureGalleryLoaded();
  return galleryLoaded && !remoteMode && !switching;
}

// The hallway wall, built from the current albums (at once when it already stands).
function ensureGalleryArranged() {
  return ensureGalleryLoaded().then(() => {
    if (!remoteMode && !switching && place < 0) return arrange(-1, 0);
  });
}

// drawGallery() calls this every frame: the first look into 照片厅 loads and hangs the doors.
// From the hall that means an open door; a shut one never reads the albums.
const GALLERY_WAIT = '正在载入相册…';
let galleryWaking = false, galleryStuck = null;      // the albums whose wall could not be built
function wakeGallery() {
  if (galleryWaking || remoteMode || switching || place >= 0) return;
  if (galleryLoaded ? arrangedSource === albums || galleryStuck === albums : galleryFailed) return;
  if (typeof currentRoomName === 'function' && currentRoomName() !== '照片厅' &&
      !(typeof wings !== 'undefined' && wings.find(w => w.name === '照片厅')?.angle > 0)) return;
  galleryWaking = true;
  say(GALLERY_WAIT);
  ensureGalleryArranged().catch(error => {
    console.warn(error);
    galleryStuck = albums;
    say('Those pictures could not be opened. Choose the folder again.', 6000);
  }).finally(() => {
    galleryWaking = false;
    if (notice === GALLERY_WAIT) say('');
  });
}

// ---------------------------------------------------------------- idle preload
// Some seconds after the welcome menu is left, one small job per tick and only while nothing else wants the
// machine: first the album list and door covers, then (in the hallway) the tunnel pictures of the nearest
// albums. So the arches glow at once and a ride has its photos from the start.
const PRELOAD_DELAY_MS = 3500, PRELOAD_BOOT_MS = 3000, PRELOAD_TICK_MS = 320, PRELOAD_REST_MS = 1000;
const PRELOAD_ECHOES = [12, 6];          // from the nearest album, then the next one
const houseGalleryPreload = (() => {
  let timer = 0, started = false, leftAt = 0, loadAsked = false;
  const covered = new WeakSet();         // covers decoded once: never again, even after eviction
  const now = () => performance.now();
  const busy = () => (typeof playing !== 'undefined' && playing === true) || switching
    || (typeof document !== 'undefined' && (document.hidden
      || [...(document.querySelectorAll?.('video') || [])].some(v => !v.paused && !v.ended)))
    || !!window.houseCinema?.siteEmbedPlaying?.();
  function coverJob() {
    for (const album of albums.slice(0, MAX_ALBUMS)) {
      const photo = album.photos[0];
      if (!photo) continue;
      if (!photo.thumb) {
        if (photo._remote && !covered.has(photo)) { covered.add(photo); requestRemote(photo, 'thumb'); return Promise.resolve(); }
        continue;
      }
      const max = depthOf(photo.depth) ? 1024 : 512;
      if (covered.has(photo.thumb)) continue;
      covered.add(photo.thumb);
      return shrink(photo.thumb, max).then(c => warmPut(photo.thumb, max, c));
    }
    return null;
  }
  function echoJob() {
    if (place >= 0 || typeof housePhotoTunnel === 'undefined') return null;
    if (typeof currentRoomName === 'function' && currentRoomName() !== '照片厅') return null;
    const doors = items.filter(d => d.type === 'door' && d.to >= 0 && albums[d.to])
      .sort((a, b) => Math.abs(a.x - kid.x) - Math.abs(b.x - kid.x));
    for (const [k, count] of PRELOAD_ECHOES.entries()) {
      if (!doors[k]) break;
      const plan = memoryPlan(albums[doors[k].to].photos.filter(canShow), housePhotoTunnel.SLOTS);
      for (const photo of [...new Set(plan.filter(Boolean))].slice(0, count)) {
        const blob = photo.thumb || photo.blob, max = depthOf(photo.depth) ? 1024 : WARM_ECHO;
        if (warmGet(blob, max)) continue;                 // asking also keeps it fresh
        return shrink(blob, max).then(c => warmPut(blob, max, c));
      }
    }
    return null;
  }
  async function step() {
    if (!galleryLoaded && !remoteMode) {
      if (loadAsked) return;                             // one try; the hallway reports a failure itself
      loadAsked = true;
      await ensureGalleryLoaded();
      return;
    }
    await (coverJob() || echoJob());
  }
  function later(ms, fn) { timer = setTimeout(fn, ms); }
  function tick() {
    if (!started) return;
    if (busy()) { later(PRELOAD_REST_MS, tick); return; }
    const run = () => step().catch(error => console.warn(error)).then(() => { if (started) later(PRELOAD_TICK_MS, tick); });
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: PRELOAD_REST_MS });
    else run();
  }
  // Waits for the welcome menu to be left, and never works during the first seconds of boot.
  function watch() {
    if (typeof menuOpen !== 'undefined' && menuOpen) leftAt = 0;
    else leftAt ||= now();
    if (leftAt && now() - leftAt >= PRELOAD_DELAY_MS && now() >= PRELOAD_BOOT_MS) { tick(); return; }
    later(500, watch);
  }
  return Object.freeze({
    start() { if (!started) { started = true; watch(); } },
    stop() { started = false; clearTimeout(timer); },
    size: () => warm.size,
  });
})();

if (typeof window !== 'undefined') {
  window.houseGalleryPreload = houseGalleryPreload;
  if (window.document?.documentElement) houseGalleryPreload.start();
  window.ensureGalleryLoaded = ensureGalleryLoaded;
  window.houseGalleryRemote = () => remoteMode;
  window.houseGallerySync = Object.freeze({
    enterGuestIsolation, clearRemote, enterRemote, updateRemote, applyPhotoBlob, leaveRemote, showMemoryPhoto,
    inMemoryView: () => !!memoryView,
    memoryPhoto: () => (memoryView ? (albums[memoryView.ai]?.photos?.[memoryView.pi] || null) : null),
  });
}
