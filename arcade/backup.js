'use strict';
// Eight ASCII digits give the JSON length in bytes. Media follow in order,
// so even a long video doesn't need a base64 string or a giant ArrayBuffer.
function packHouse() {
  const media = [];
  function part(blob) {
    if (!blob) return null;
    media.push(blob);
    return [blob.size, blob.type];
  }
  const header = new Blob([JSON.stringify({
    format: 'house-1', worlds: readSaves(), firstPerson, musicOn,
    best: localStorage.getItem('gc-best'),
    albums: albums.map(a => ({ ...a, music: part(a.music),
      photos: a.photos.map(p => ({ ...p, blob: part(p.blob), thumb: part(p.thumb) })) }))
  })]);
  if (header.size > 99999999) throw Error('Index too large');
  return new Blob([String(header.size).padStart(8, '0'), header, ...media]);
}

async function unpackHouse(file) {
  function check(ok) { if (!ok) throw Error('Invalid or incomplete .house file'); }
  const n = Number(await file.slice(0,8).text());
  check(Number.isInteger(n) && n > 0 && n <= 99999999);
  let offset = 8 + n;
  const data = JSON.parse(await file.slice(8,offset).text());
  check(data.format === 'house-1' && Array.isArray(data.worlds) && data.worlds.every(validImport)
    && Array.isArray(data.albums) && typeof data.firstPerson === 'boolean' && typeof data.musicOn === 'boolean');
  function part(pair, pattern) {
    check(Array.isArray(pair) && Number.isSafeInteger(pair[0]) && pair[0] > 0 && pattern.test(pair[1]));
    const start = offset;
    offset += pair[0];
    check(offset <= file.size);
    return file.slice(start, offset, pair[1]);
  }
  for (const a of data.albums) {
    check((a.story == null || typeof a.story === 'string') &&
      (a.typed == null || (typeof a.typed === 'object' && Object.values(a.typed).every(t => typeof t === 'string'))) &&
      // ★ stars: { photo name: taken time or null }
      (a.wall == null || (typeof a.wall === 'object' && !Array.isArray(a.wall) &&
        Object.values(a.wall).every(t => t === null || Number.isFinite(t)))));
    check(typeof a.name === 'string' && a.name && Array.isArray(a.photos) && a.photos.length);
    if (a.music) a.music = part(a.music, /^audio\//);
    for (const p of a.photos) {
      check(typeof p.name === 'string' && (p.caption == null || typeof p.caption === 'string') &&
        (p.taken == null || (Number.isFinite(p.taken) && Math.abs(p.taken) <= 8640000000000000)));
      p.blob = part(p.blob, p.video ? /^video\/mp4$/ : /^image\/jpeg$/);
      p.thumb = part(p.thumb, /^image\/jpeg$/);
      const bitmap = await createImageBitmap(p.thumb);
      bitmap.close();
    }
  }
  check(offset === file.size);
  return data;
}

// ---------------------------------------------------------------- restoring again
// 恢复小屋 can be done again and again (Chrome → Safari and back). It only adds:
// - a world or door that is exactly the same as one here is skipped;
// - a door that changed asks: keep both, or skip. It never replaces a door;
// - a world that changed only in the file (not here since the last restore) is updated;
//   if it changed in both places, it asks: keep both, or skip.

// The same text for the same data, whatever order the keys were written in.
function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined)
    .map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v ?? null);
}

// A short fingerprint of what matters in a world: not its name (a kept copy is renamed),
// where the kid stands or when it was played.
function worldPrint(w) {
  const { id, name, played, room, restored, from, ...rest } = w;
  rest.games ||= {};
  const text = stable(rest);
  let h = 0x811c9dc5;                    // FNV-1a hash
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36) + '.' + text.length;
}

// Is this world from the file one we have here? Same id, a copy of it, or (restored before
// ids were kept) the same name and the same start time.
const sameWorld = (here, w) => here.id === w.id || here.from === w.id ||
  (here.name === w.name && here.created != null && here.created === w.created);

async function sameBlob(x, y) {
  if (!x || !y) return !x && !y;
  if (x.size !== y.size) return false;
  try {
    const STEP = 4 * 1024 * 1024;        // a few MB at a time: a video can be big
    for (let at = 0; at < x.size; at += STEP) {
      const [p, q] = await Promise.all([x.slice(at, at + STEP).arrayBuffer(), y.slice(at, at + STEP).arrayBuffer()]);
      const u = new Uint8Array(p), v = new Uint8Array(q);
      for (let i = 0; i < u.length; i++) if (u[i] !== v[i]) return false;
    }
    return true;
  } catch { return false; }             // cannot tell: treat it as different
}

const albumWords = a => stable({ story: a.story || '', typed: a.typed || {}, wall: a.wall || {} });
const photoWords = p => stable({ name: p.name, caption: p.caption || '', taken: p.taken ?? null, video: !!p.video });

// Exactly the same door: words, stars, music, and every photo's bytes.
async function sameAlbum(a, b) {
  if (a.photos.length !== b.photos.length || albumWords(a) !== albumWords(b)) return false;
  if (!a.photos.every((p, i) => photoWords(p) === photoWords(b.photos[i]))) return false;
  if (!await sameBlob(a.music, b.music)) return false;
  for (let i = 0; i < a.photos.length; i++) {
    const p = a.photos[i], q = b.photos[i];
    if (!await sameBlob(p.thumb, q.thumb) || !await sameBlob(p.blob, q.blob)) return false;
  }
  return true;
}

// In a few words, how the door in the file differs from the one here.
function albumDiff(file, here) {
  const mine = new Map(here.photos.map(p => [p.name, p]));
  const theirs = new Set(file.photos.map(p => p.name));
  const added = file.photos.filter(p => !mine.has(p.name)).length;
  const gone = here.photos.filter(p => !theirs.has(p.name)).length;
  const changed = file.photos.filter(p => mine.has(p.name) &&
    (photoWords(p) !== photoWords(mine.get(p.name)) || p.blob.size !== mine.get(p.name).blob.size)).length;
  const out = [];
  if (added) out.push('文件里多 ' + added + ' 张');
  if (gone) out.push('这里多 ' + gone + ' 张');
  if (changed) out.push(changed + ' 张不同');
  if ((file.story || '') !== (here.story || '')) out.push('故事不同');
  if (stable(file.typed || {}) !== stable(here.typed || {})) out.push('打的字不同');
  if (stable(file.wall || {}) !== stable(here.wall || {})) out.push('★ 不同');
  if (!out.length) out.push('音乐或照片内容不同');
  return out.join(' · ');
}

const escapeRe = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function restoreHouse(file) {
  const data = await unpackHouse(file);
  const here = readSaves();
  const current = world && here.find(w => w.id === world.id);

  // Doors first: the worlds need to know where each door ended up.
  const names = new Map(), newAlbums = [], used = new Set(albums.map(a => a.name));
  let sameDoors = 0, skippedDoors = 0;
  for (let i = 0; i < data.albums.length; i++) {
    const a = data.albums[i], original = a.name;
    menuNote.textContent = '正在比较相册 ' + (i + 1) + ' / ' + data.albums.length + '…';
    // "Trip" and its earlier copies "Trip (2)", "Trip (3)"…
    const copy = new RegExp('^' + escapeRe(original) + ' \\(\\d+\\)$');
    const candidates = albums.filter(b => b.name === original || copy.test(b.name));
    let match = null;
    for (const b of candidates) if (await sameAlbum(a, b)) { match = b; break; }
    if (match) { names.set(original, match.name); sameDoors++; continue; }
    if (candidates.length) {
      const users = data.worlds.filter(w => w.room?.album === original).map(w => '“' + w.name + '”');
      const keep = confirm('相册 “' + original + '” 和这里的不一样：' + albumDiff(a, candidates[0]) +
        '\n\n确定 OK = 两个都保留（文件里的另存为新门）\n取消 Cancel = 跳过，不导入这个相册' +
        (users.length ? '\n\n跳过的话，' + users.join('、') + ' 会打开这里已有的 “' + original + '”。' : ''));
      if (!keep) { skippedDoors++; continue; }
    }
    for (let k = 2; used.has(a.name); k++) a.name = original + ' (' + k + ')';
    used.add(a.name);
    names.set(original, a.name);
    newAlbums.push(a);
  }
  if (albums.length + newAlbums.length > MAX_ALBUMS)
    throw Error('要新加 ' + newAlbums.length + ' 扇门，超过 20 扇，未导入。');

  // Worlds.
  const worlds = here.map(w => ({ ...w }));
  const usedIds = new Set(worlds.map(w => w.id));
  let added = 0, updated = 0, sameWorlds = 0, skippedWorlds = 0, marked = 0;
  for (const w of data.worlds) {
    if (w.room?.album) w.room.album = names.get(w.room.album) || w.room.album;
    const print = worldPrint(w);
    const matches = worlds.filter(x => sameWorld(x, w));
    const same = matches.find(x => worldPrint(x) === print);
    if (same) {                          // nothing new in it; maybe it was played further on there
      sameWorlds++;
      if (same.restored !== print) { same.restored = print; marked++; }
      if ((w.played || 0) > (same.played || 0) && same.id !== current?.id) {
        Object.assign(same, { room: w.room, played: w.played });
        updated++; sameWorlds--;
      }
      continue;
    }
    // Not changed here since it last came from a file: the file's copy is simply newer.
    // If a kept copy of it is here, that copy is the one to bring up to date.
    const untouched = matches.filter(x => x.restored && x.restored === worldPrint(x));
    const behind = untouched.find(x => x.from === w.id) || (matches.length === 1 ? untouched[0] : null);
    if (behind) {
      const { restored, from, ...rest } = w;
      Object.assign(behind, rest, { id: behind.id, name: behind.name, restored: print },
        behind.id === current?.id ? { room: behind.room, played: behind.played } : {});
      updated++;
      continue;
    }
    if (matches.length && !confirm('世界 “' + w.name + '” 在这里和文件里都改过了。\n\n' +
      '确定 OK = 两个都保留（文件里的另存为 “' + w.name + ' (另一份)”）\n取消 Cancel = 跳过')) {
      skippedWorlds++;
      continue;
    }
    const copy = { ...w, restored: print };
    if (usedIds.has(copy.id) || matches.length) {
      copy.from = w.id;
      copy.id = newId();
      if (matches.length) copy.name = w.name + ' (另一份)';
    }
    usedIds.add(copy.id);
    worlds.push(copy);
    added++;
  }

  if (!added && !updated && !newAlbums.length) {
    if (marked) writeSaves(worlds);      // only remembers they match, changes nothing you see
    menuNote.textContent = '都已经在这里了，没有新内容 · Everything is already here.' +
      (skippedDoors + skippedWorlds ? '（跳过 ' + (skippedDoors + skippedWorlds) + ' 项）' : '');
    return;
  }
  if (!confirm('恢复小屋：\n' +
    '世界：新加 ' + added + ' · 更新 ' + updated + ' · 已有 ' + sameWorlds + (skippedWorlds ? ' · 跳过 ' + skippedWorlds : '') + '\n' +
    '相册：新加 ' + newAlbums.length + ' · 已有 ' + sameDoors + (skippedDoors ? ' · 跳过 ' + skippedDoors : '') + '\n\n' +
    '不会删除任何东西。也恢复视角和音乐设置，保留较高的游戏纪录。继续？')) return;
  const old = localStorage.getItem(SAVE_KEY);
  if (!writeSaves(worlds)) return;
  try {
    await commitAlbums(albums.concat(newAlbums));
  } catch (error) {
    if (old === null) localStorage.removeItem(SAVE_KEY);
    else localStorage.setItem(SAVE_KEY, old);
    throw error;
  }
  if (current) world = worlds.find(w => w.id === current.id) || world;
  menu.inert = false;
  showMenu();
  menuNote.textContent = '恢复完成 · Restored';
  try {
    if (firstPerson !== data.firstPerson) toggleView();
    if (musicOn !== data.musicOn) toggleMusic();
    if (+data.best > +localStorage.getItem('gc-best')) localStorage.setItem('gc-best', String(+data.best));
    await arrange(place,page);
  } catch { menuNote.textContent = '数据已恢复，请刷新并检查设置。'; }
}

async function backupAction(file) {
  if (switching) return;
  switching = true;
  menu.inert = true;
  menuNote.textContent = '正在准备…';
  try {
    await galleryReady;
    if (!galleryLoaded) throw Error('Gallery unavailable');
    menuNote.textContent = '';
    if (file) await restoreHouse(file);
    else {
      const link = document.createElement('a');
      link.download = 'Home-' + new Date().toISOString().slice(0,10) + '.house';
      link.href = URL.createObjectURL(packHouse());
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      menuNote.textContent = '请检查下载文件。含私人媒体，请妥善保管。';
    }
  } catch (err) { menuNote.textContent = '备份操作失败 · ' + err.message; }
  finally { menu.inert = false; switching = false; }
}
const houseInput = document.getElementById('houseInput');
document.getElementById('backup').onclick = () => backupAction();
document.getElementById('restore').onclick = () => houseInput.click();
houseInput.onchange = () => {
  if (houseInput.files.length) backupAction(houseInput.files[0]);
  houseInput.value = '';
};
