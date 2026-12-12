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

async function restoreHouse(file) {
  const data = await unpackHouse(file);
  if (albums.length + data.albums.length > MAX_ALBUMS) throw Error('超过 20 扇门，未导入。请在空白浏览器中恢复。');
  const used = new Set(albums.map(a => a.name)), names = new Map();
  for (const a of data.albums) {
    const original = a.name;
    for (let i = 2; used.has(a.name); i++) a.name = original + ' (' + i + ')';
    names.set(original, a.name);
    used.add(a.name);
  }
  for (const w of data.worlds) {
    w.id = newId();
    if (w.room?.album) w.room.album = names.get(w.room.album) || w.room.album;
  }
  if (!confirm('追加 ' + data.worlds.length + ' 个世界、' + data.albums.length +
    ' 个相册？同名相册会另存。恢复视角和音乐设置，保留较高的游戏纪录。')) return;
  const old = localStorage.getItem(SAVE_KEY);
  const existing = old ? JSON.parse(old).worlds : [];
  if (!writeSaves(existing.concat(data.worlds))) return;
  try {
    await commitAlbums(albums.concat(data.albums));
  } catch (error) {
    if (old === null) localStorage.removeItem(SAVE_KEY);
    else localStorage.setItem(SAVE_KEY, old);
    throw error;
  }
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
