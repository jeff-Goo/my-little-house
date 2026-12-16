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
      photos: a.photos.map(p => ({ ...p, depth: p.video || backupPortal(p.portal) ? undefined : backupDepth(p.depth),
        portal: p.video ? undefined : backupPortal(p.portal), portalAspect: p.video || !backupPortal(p.portal) ? undefined : backupAspect(p.portalAspect),
        blob: part(p.blob), thumb: part(p.thumb) })) }))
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
      // 3D portal photos carry an H3D1 scene (application/x-house-3d) and a JPEG cover.
      const portal = p.video ? undefined : backupPortal(p.portal);
      p.blob = part(p.blob, p.video ? /^video\/mp4$/ : portal ? /^application\/x-house-3d$/ : /^image\/jpeg$/);
      if (portal) {
        check(p.blob.size >= 4);
        const magic = new Uint8Array(await p.blob.slice(0, 4).arrayBuffer());
        check(magic[0] === 0x48 && magic[1] === 0x33 && magic[2] === 0x44 && magic[3] === 0x31);
      }
      p.thumb = part(p.thumb, /^image\/jpeg$/);
      if (portal) { p.portal = portal; p.portalAspect = backupAspect(p.portalAspect) ?? 1.5; delete p.depth; }
      else { delete p.portal; delete p.portalAspect; }
      // 3D depth photos: keep 'tb' | 'lr', drop anything else (old backups simply have none).
      if (!portal) { if (backupDepth(p.depth) && !p.video) p.depth = backupDepth(p.depth); else delete p.depth; }
      const bitmap = await createImageBitmap(p.thumb);
      bitmap.close();
    }
  }
  check(offset === file.size);
  return data;
}

// The only depth layouts a 3D photo may have (photo-depth.js); undefined is left out of the JSON.
function backupDepth(d) { return d === 'tb' || d === 'lr' ? d : undefined; }
// 3D portal photos (photo-portal.js): 'ply' | 'splat', and the cover's aspect in [0.5, 2.2].
function backupPortal(v) { return v === 'ply' || v === 'splat' ? v : undefined; }
function backupAspect(v) { return typeof v === 'number' && v >= 0.5 && v <= 2.2 ? v : undefined; }

// ---------------------------------------------------------------- restoring again
// 恢复小屋 can be done again and again (Chrome → Safari and back). It only adds:
// - a world or door that is exactly the same as one here is skipped;
// - a door that changed asks: keep both, or skip. It never replaces a door;
// - a world is updated without a question only when it is not changed here since the last
//   restore AND the file's copy was played later. A clock cannot prove ancestry,
//   so the local copy is retained before replacing content.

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
  const { id, name, played, room, restored, restoredAt, from, ...rest } = w;
  rest.games ||= {};
  const text = stable(rest);
  let h = 0x811c9dc5;                    // FNV-1a hash
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36) + '.' + text.length;
}

// Is this world from the file one we have here? Same id, a copy of it, or (restored before
// ids were kept) the same name and the same start time.
// A play time we can trust: a positive number. Missing, 0 or broken means "we cannot tell".
const time = v => Number.isFinite(v) && v > 0 ? v : null;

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
const photoWords = p => stable({ name: p.name, caption: p.caption || '', taken: p.taken ?? null, video: !!p.video, depth: p.video ? null : (backupDepth(p.depth) || null),
  portal: p.video ? undefined : backupPortal(p.portal), portalAspect: p.video || !backupPortal(p.portal) ? undefined : backupAspect(p.portalAspect) });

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
  const old=localStorage.getItem(SAVE_KEY);
  const here=checkedWorlds(old);
  const guard=()=>{
    if(localStorage.getItem(SAVE_KEY)!==old) throw Error('存档已在别处更改，请刷新后重试。');
  };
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
  const before = [];                     // worlds as they were here, before an update
  for (const w of data.worlds) {
    if (w.room?.album) w.room.album = names.get(w.room.album) || w.room.album;
    const print = worldPrint(w);
    const matches = worlds.filter(x => sameWorld(x, w));
    const same = matches.find(x => worldPrint(x) === print);
    if (same) {                          // nothing new in it; maybe it was played further on there
      sameWorlds++;
      // Remember which copy it matches and how far that copy was played.
      const known = [time(w.played), same.restored === print ? time(same.restoredAt) : null].filter(Boolean);
      const at = known.length ? Math.max(...known) : null;
      if (same.restored !== print || same.restoredAt !== at) { same.restored = print; same.restoredAt = at; marked++; }
      if (time(w.played) && time(w.played) > (time(same.played) || 0) && same.id !== current?.id) {
        Object.assign(same, { room: w.room, played: w.played });
        updated++; sameWorlds--;
      }
      continue;
    }
    // Require a later timestamp and an unchanged local baseline.
    // If a kept copy of it is here, that copy is the one to bring up to date.
    const untouched = matches.filter(x => x.restored && x.restored === worldPrint(x));
    // Both times must be real (positive) to compare; a stored 0 or a missing time never counts.
    const newer = x => time(w.played) !== null && time(x.restoredAt) !== null && w.played > x.restoredAt;
    const candidate = untouched.find(x => x.from === w.id) || (matches.length === 1 ? untouched[0] : null);
    // Opening a stale device can advance played without adding the missing
    // diary days or game records. Keep those out of the automatic path.
    const missing=candidate && ['journal','projects','games'].some(field=>
      Object.keys(candidate[field]||{}).some(key=>!Object.hasOwn(w[field]||{},key)));
    const behind = candidate && newer(candidate) && !missing ? candidate : null;
    if (behind) {
      // A later time still can't prove the file came from this copy (a stale copy opened later on
      // another computer gets a new time). Keep the old contents in the local recovery shelf.
      before.push(JSON.parse(JSON.stringify(behind)));
      const { restored, restoredAt, from, ...rest } = w;
      // Use the exact incoming payload so a repeat import remains idempotent.
      const replacement={...rest,id:behind.id,name:behind.name,restored:print,restoredAt:w.played};
      if(behind.from) replacement.from=behind.from;
      if(behind.id===current?.id) {
        replacement.room=behind.room;
        replacement.played=Math.max(time(behind.played)||0,w.played);
      }
      worlds[worlds.indexOf(behind)]=replacement;
      updated++;
      continue;
    }
    const why = missing ? '文件里缺少这里已有的日记、笔记或游戏记录。' : candidate ? '文件里的可能是更早的备份，不能确定比这里的新。' : '在这里和文件里都改过了。';
    if (matches.length && !confirm('世界 “' + w.name + '”：' + why + '\n\n' +
      '确定 OK = 两个都保留（文件里的另存为 “' + w.name + ' (另一份)”）\n取消 Cancel = 跳过')) {
      skippedWorlds++;
      continue;
    }
    const copy = { ...w, restored: print, restoredAt: time(w.played) };
    if (usedIds.has(copy.id) || matches.length) {
      copy.from = w.id;
      copy.id = newId();
      if (matches.length) copy.name = w.name + ' (另一份)';
    }
    usedIds.add(copy.id);
    worlds.push(copy);
    added++;
  }

  guard();
  if (!added && !updated && !newAlbums.length) {
    if (marked && !writeSaves(worlds)) return;      // only remembers they match, changes nothing you see
    if(marked && current) world=worlds.find(x=>x.id===current.id)||world;
    menuNote.textContent = '都已经在这里了，没有新内容 · Everything is already here.' +
      (skippedDoors + skippedWorlds ? '（跳过 ' + (skippedDoors + skippedWorlds) + ' 项）' : '');
    return;
  }
  if (!confirm('恢复小屋：\n' +
    '世界：新加 ' + added + ' · 更新 ' + updated + ' · 已有 ' + sameWorlds + (skippedWorlds ? ' · 跳过 ' + skippedWorlds : '') + '\n' +
    '相册：新加 ' + newAlbums.length + ' · 已有 ' + sameDoors + (skippedDoors ? ' · 跳过 ' + skippedDoors : '') + '\n\n' +
    '不会删除任何东西。' + (before.length ? '更新前的 ' + before.length + ' 个世界会先保存在本浏览器，可在菜单找回。也会尝试下载 JSON。' : '') +
    '也恢复视角和音乐设置，保留较高的游戏纪录。继续？')) return;
  guard();
  if(before.length) {
    try { recoveryShelf.keep(before); }
    catch {
      menuNote.textContent='无法安全保存旧版本，已停止恢复。请检查浏览器空间。';
      return;
    }
  }
  if (typeof window !== 'undefined' && window.houseGalleryRemote?.()) {
    menuNote.textContent = '正在朋友家做客：房主的相册只读，不能备份或恢复。离开房间后再试。';
    return;
  }
  if(!writeSaves(worlds)) {
    const failure=menuNote.textContent;
    showMenu();
    menuNote.textContent=failure;
    return;
  }
  const written=JSON.stringify({version:1,worlds});
  try {
    await commitAlbums(albums.concat(newAlbums));
  } catch {
    let rolledBack=false;
    try {
      if(localStorage.getItem(SAVE_KEY)===written) {
        if(old===null) localStorage.removeItem(SAVE_KEY);
        else localStorage.setItem(SAVE_KEY,old);
        rolledBack=localStorage.getItem(SAVE_KEY)===old;
      }
    } catch { /* The separate copy remains available. */ }
    if(!rolledBack) world=null;
    showMenu();
    menuNote.textContent=rolledBack?'相册写入失败，世界已还原。':
      '相册写入失败，无法确认世界是否还原。请先核对存档。';
    return;
  }
  if(current) world=worlds.find(w=>w.id===current.id)||world;
  menu.inert=false;
  showMenu();
  menuNote.textContent='恢复完成 · Restored';
  if(before.length) {
    menuNote.textContent+='。旧版本保存在本浏览器，点击「找回旧版本」。';
    try {
      recoveryShelf.download(JSON.stringify({app:'gameroom',version:1,worlds:before}));
      menuNote.textContent+=' 已请求下载 JSON，请检查下载目录。';
    } catch { menuNote.textContent+=' 未能请求下载，可稍后手动导出。'; }
  }
  try {
    if (firstPerson !== data.firstPerson) toggleView();
    if (musicOn !== data.musicOn) toggleMusic();
    if (+data.best > +localStorage.getItem('gc-best')) localStorage.setItem('gc-best', String(+data.best));
    await arrange(place,page);
  } catch { menuNote.textContent = '数据已恢复，请刷新并检查设置。'; }
}

async function backupAction(file) {
  if (switching) return;
  if (typeof window !== 'undefined' && window.houseGalleryRemote?.()) {
    // Guest mode shows the host's albums: never export them, never restore over them.
    menuNote.textContent = '正在朋友家做客：房主的相册只读，不能备份或恢复。离开房间后再试。';
    return;
  }
  switching = true;
  menu.inert = true;
  menuNote.textContent = '正在准备…';
  try {
    await galleryReady;
    if (typeof window !== 'undefined' && window.houseGalleryRemote?.()) {
      menuNote.textContent = '正在朋友家做客：房主的相册只读，不能备份或恢复。离开房间后再试。';
      return;
    }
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
