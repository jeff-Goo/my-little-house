/* 回忆时间轴 · 本地相册索引（经典脚本；仅内存状态，无持久化、无网络） */
const albumLibrary = (() => {
  const PAGE_SIZE = 12;
  const FILTERS = [['all', '全部'], ['today', '那年今日'], ['wall', '★ 上墙'], ['video', '视频']];
  const SORTS = [['newest', '最新优先'], ['oldest', '最早优先']];
  let urls = [];
  let closeHooked = false;

  function revokeAll() {
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls = [];
  }

  function safe(fn, fallback) {
    try { return fn(); } catch { return fallback; }
  }

  function text(value) {
    return value == null ? '' : String(value);
  }

  function validTime(t) {
    return typeof t === 'number' && Number.isFinite(t) && !Number.isNaN(new Date(t).getTime());
  }

  /* 建立索引：保留原始相册/照片下标，重名也互不影响 */
  function buildIndex(list) {
    const entries = [];
    list.forEach((album, ai) => {
      const photos = album && Array.isArray(album.photos) ? album.photos : [];
      photos.forEach((photo, pi) => {
        if (!photo) return;
        let time = validTime(photo.taken) ? photo.taken : null;
        const raw = time === null ? '' : text(safe(() => localDate(new Date(time)), ''));
        const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
        if (!date) time = null;
        entries.push({
          album, photo, ai, pi, time, date,
          wall: Boolean(safe(() => onWall(album, photo), false)),
          video: Boolean(photo.video),
          fields: [photo.name, album.name, safe(() => captionOf(album, photo), '')]
            .map((v) => text(v).toLocaleLowerCase()),
        });
      });
    });
    return entries;
  }

  function matches(e, s, todayYMD) {
    if (s.album !== 'all' && e.ai !== Number(s.album)) return false;
    if (s.filter === 'wall' && !e.wall) return false;
    if (s.filter === 'video' && !e.video) return false;
    if (s.filter === 'today') {
      if (!e.date || !todayYMD) return false;
      if (e.date.slice(5) !== todayYMD.slice(5) || e.date.slice(0, 4) >= todayYMD.slice(0, 4)) return false;
    }
    const q = s.query.trim().toLocaleLowerCase();
    return !q || e.fields.some((f) => f.includes(q)); // 纯文本字面匹配
  }

  /* 未知时间永远排在最后；同时间按原始顺序 */
  function compare(sort) {
    return (a, b) => {
      if (a.time === null || b.time === null) {
        if (a.time !== b.time) return a.time === null ? 1 : -1;
      } else if (a.time !== b.time) {
        return sort === 'oldest' ? a.time - b.time : b.time - a.time;
      }
      return a.ai - b.ai || a.pi - b.pi;
    };
  }

  function field(parent, labelText, control) {
    const label = element('label', '', parent);
    label.className = 'albumLibrary-field';
    element('span', labelText, label);
    label.append(control);
    return control;
  }

  function makeSelect(options, value) {
    const sel = document.createElement('select');
    options.forEach(([v, t]) => { element('option', t, sel).value = v; });
    sel.value = value;
    return sel;
  }

  function button(label, parent, onClick) {
    const btn = element('button', label, parent);
    btn.type = 'button';
    btn.addEventListener('click', onClick);
    return btn;
  }

  function open(today, offset, retried = false) {
    revokeAll();
    sheet('回忆时间轴');
    const desk = document.getElementById('desk');
    if (!desk) return;
    desk.dataset.mode = 'timeline';
    if (!closeHooked) {
      desk.addEventListener('close', () => {
        if(desk.open) return;
        delete desk.dataset.mode;
        revokeAll();
        // Clear search terms and the temporary photo index when dismissed.
        desk.querySelector('.albumLibrary')?.remove();
      });
      closeHooked = true;
    }

    // The saved albums are read the first time they are wanted; the dialog waits with a note.
    if (typeof galleryLoaded !== 'undefined' && !galleryLoaded && !window.houseGalleryRemote?.() &&
        typeof ensureGalleryLoaded === 'function' && !retried) {
      const note = element('p', '正在载入相册…', desk);
      note.className = 'albumLibrary-status';
      note.setAttribute('role', 'status');
      ensureGalleryLoaded().then(() => {
        // Closed, or showing something else by now: leave it alone.
        if (desk.open && desk.dataset.mode === 'timeline' && note.isConnected) open(today, offset, true);
      });
      return;
    }

    const list = typeof albums !== 'undefined' && Array.isArray(albums) ? albums : [];
    const entries = buildIndex(list);
    const defaults = { query: '', album: 'all', filter: 'all', sort: 'newest' };
    const state = { ...defaults, filter: today ? 'today' : 'all',
      page: Math.max(0, Math.floor(Number(offset) / PAGE_SIZE) || 0) };

    const root = element('section', '', desk);
    root.className = 'albumLibrary';
    root.setAttribute('aria-label', '本地相册索引');

    const form = element('form', '', root);
    form.className = 'albumLibrary-controls';
    form.setAttribute('role', 'search');
    form.addEventListener('submit', (ev) => ev.preventDefault());

    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = '名称、相册或说明';
    search.autocomplete = 'off';
    field(form, '搜索', search).parentElement.classList.add('albumLibrary-search');

    const albumOptions = [['all', '全部相册']].concat(list.map((a, i) => [
      String(i), `${i + 1}. ${text(a && a.name) || '未命名相册'}`]));
    const albumSel = field(form, '相册', makeSelect(albumOptions, state.album));
    const filterSel = field(form, '筛选', makeSelect(FILTERS, state.filter));
    const sortSel = field(form, '排序', makeSelect(SORTS, state.sort));

    const status = element('p', '', root);
    status.className = 'albumLibrary-status';
    status.setAttribute('aria-live', 'polite');
    status.tabIndex = -1;

    const grid = element('ol', '', root);
    grid.className = 'albumLibrary-grid';
    const empty = element('div', '', root);
    empty.className = 'albumLibrary-empty';

    const pager = element('nav', '', root);
    pager.className = 'albumLibrary-pager';
    pager.setAttribute('aria-label', '翻页');
    const prev = button('上一页', pager, () => turn(-1));
    const pageInfo = element('span', '', pager);
    const next = button('下一页', pager, () => turn(1));

    function turn(delta) {
      state.page += delta;
      render();
      status.focus();
    }

    function update(key, value) {
      state[key] = value;
      state.page = 0;
      render();
    }

    function reset() {
      Object.assign(state, defaults, { page: 0 });
      search.value = '';
      albumSel.value = filterSel.value = 'all';
      sortSel.value = 'newest';
      render();
      search.focus();
    }

    search.addEventListener('input', () => update('query', search.value));
    albumSel.addEventListener('change', () => update('album', albumSel.value));
    filterSel.addEventListener('change', () => update('filter', filterSel.value));
    sortSel.addEventListener('change', () => update('sort', sortSel.value));

    function card(e) {
      const btn = button('', element('li', '', grid), () => {
        // A guest with 回忆馆 but not 照片厅 opens the starred photo without entering the gallery.
        if (e.photo._remote && window.houseNet?.isGuest?.() && !window.houseNet?.canEnterRoom?.('照片厅')) {
          desk.close();
          window.houseGallerySync?.showMemoryPhoto?.(e.ai, e.pi);
        } else travel('照片厅', e.ai, e.pi);
      });
      btn.className = 'albumLibrary-photo';
      btn.dataset.albumIndex = String(e.ai);
      btn.dataset.photoIndex = String(e.pi);
      btn.title=text(e.album.name)+' · '+text(e.photo.name);
      const flags = [e.wall && '已上墙', e.video && '视频'].filter(Boolean);
      btn.setAttribute('aria-label',
        [`相册 ${e.ai + 1} 第 ${e.pi + 1} 张`, e.date || '日期未知', ...flags].join('，'));

      const frame = element('span', '', btn);
      frame.className = 'albumLibrary-frame';
      if (e.photo && e.photo.id) frame.dataset.photoId = e.photo.id;
      if (!(e.photo.thumb instanceof Blob) && e.photo._remote) {
        // The host's thumbnail is still on its way (peer to peer).
        element('span', '加载中…', frame).className = 'albumLibrary-missing';
        window.housePhotoSync?.request?.(e.photo.id, 'thumb');
      } else if (e.photo.thumb instanceof Blob) {
        const img = element('img', '', frame);
        img.alt = '';
        img.decoding = 'async';
        showThumb(img, e.photo.thumb, e.photo);
      } else {
        element('span', '无缩略图', frame).className = 'albumLibrary-missing';
      }
      if (e.wall) element('span', '★', frame).className = 'albumLibrary-badge is-wall';
      if (e.video) element('span', '▶', frame).className = 'albumLibrary-badge is-video';
      frame.querySelectorAll('.albumLibrary-badge').forEach((b) => b.setAttribute('aria-hidden', 'true'));
      element('span', e.date || '日期未知', btn).className = 'albumLibrary-date';
    }

    function render() {
      revokeAll();
      const todayYMD = text(safe(() => localDate(new Date()), ''));
      const found = entries.filter((e) => matches(e, state, todayYMD)).sort(compare(state.sort));
      const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
      state.page = Math.min(Math.max(0, state.page), pages - 1);

      grid.replaceChildren();
      empty.replaceChildren();
      found.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE).forEach(card);

      empty.hidden = found.length > 0;
      if (!entries.length) {
        element('p', typeof galleryLoaded !== 'undefined' && !galleryLoaded && !window.houseGalleryRemote?.()
          ? '相册暂时无法读取，请关闭后重试。' : '相册里还没有照片。', empty);
      } else if (!found.length) {
        element('p', '没有匹配的照片。', empty);
        button('清除筛选', empty, reset);
      }

      status.textContent = found.length
        ? `共 ${found.length} 张 · 第 ${state.page + 1} / ${pages} 页`
        : '共 0 张';
      if(found.length) status.textContent+=' · 缺少拍摄时间时可能使用文件日期';
      pager.hidden = found.length <= PAGE_SIZE;
      prev.disabled = state.page === 0;
      next.disabled = state.page >= pages - 1;
      pageInfo.textContent = `${state.page + 1} / ${pages}`;
    }

    search.value = state.query;
    filterSel.value = state.filter;
    if (typeof memoryWall !== 'undefined' && memoryWall && typeof memoryWall.controls === 'function') {
      memoryWall.controls();
    }
    render();
  }

  // A 3D depth photo (photo-depth.js) shows only its colour half, never the grey depth strip.
  function showThumb(img, blob, photo) {
    const depth = photo && !photo.video && typeof housePhotoDepth !== 'undefined'
      ? housePhotoDepth.validDepth(photo.depth) : null;
    const put = b => { const url = URL.createObjectURL(b); urls.push(url); img.src = url; };
    if (!depth) { put(blob); return; }
    housePhotoDepth.rgbBlob(blob, depth, 0.85).then(rgb => { if (rgb && img.isConnected !== false) put(rgb); })
      .catch(() => {});
  }

  function depthPhoto(photoId) {
    if (typeof albums === 'undefined' || !Array.isArray(albums)) return null;
    for (const a of albums) for (const p of a.photos || []) if (p && p.id === photoId) return p;
    return null;
  }

  function refreshThumb(photoId, blob) {
    if (!photoId || !(blob instanceof Blob)) return;
    const desk = document.getElementById('desk');
    if (!desk || !desk.open || desk.dataset.mode !== 'timeline') return;
    const frames = desk.querySelectorAll(`.albumLibrary-frame[data-photo-id="${CSS.escape(photoId)}"]`);
    for (const frame of frames) {
      const missing = frame.querySelector('.albumLibrary-missing');
      if (!missing) continue;
      const img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      showThumb(img, blob, depthPhoto(photoId));
      missing.replaceWith(img);
    }
  }

  return { open, refreshThumb };
})();

function timeline(today = false, offset = 0) {
  albumLibrary.open(Boolean(today), offset);
}
