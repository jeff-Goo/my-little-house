'use strict';
// 书房 local bookshelf. Books live only in this device's IndexedDB; nothing here touches the
// network. All book content reaches the page through textContent / DOM creation, never markup.
const houseStudyReader = (() => {
  const MAX_BYTES = 100 * 1024 * 1024, PART_CHARS = 20000;
  const DB_NAME = 'house-study', THEMES = ['paper', 'night', 'sepia'];
  const THEME_NAMES = { paper: '暖纸', night: '夜读', sepia: '旧书' };
  const INK = { paper: ['#fbf3e0', '#3b2a1c'], night: ['#1c1d24', '#c9c6bd'], sepia: ['#e9d6ae', '#4a3118'] };
  const typeOf = name => (/\.(pdf|txt|md)$/i.exec(String(name || '')) || [])[1]?.toLowerCase() || '';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // ------------------------------------------------------------ text
  function decodeText(buffer) {
    const b = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(b), encoding: 'utf-16le' };
    try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(b), encoding: 'utf-8' }; }
    catch { return { text: new TextDecoder('gb18030').decode(b), encoding: 'gb18030' }; }
  }

  const HEADING = /^[ \t\u3000]*第[ \t]*[0-9０-９零〇一二两三四五六七八九十百千万]+[ \t]*[章回节][^\n]{0,40}$/gm;
  function splitChapters(source) {
    const text = String(source).replace(/\r\n?/g, '\n').replace(/^\ufeff/, '');
    const marks = [...text.matchAll(HEADING)];
    if (!marks.length) {
      // No headings: cut long books into parts at line ends so one part stays quick to paginate.
      const parts = [];
      for (let i = 0; i < text.length;) {
        let end = Math.min(text.length, i + PART_CHARS);
        const nl = text.indexOf('\n', end);
        if (end < text.length && nl > 0 && nl - end < 2000) end = nl + 1;
        parts.push(text.slice(i, end));
        i = end;
      }
      return (parts.length ? parts : ['']).map((part, i) => ({ title: parts.length > 1 ? `第 ${i + 1} 部分` : '全文', text: part }));
    }
    const chapters = [];
    if (text.slice(0, marks[0].index).trim()) chapters.push({ title: '开篇', text: text.slice(0, marks[0].index) });
    marks.forEach((m, i) => chapters.push({ title: m[0].trim(), text: text.slice(m.index, marks[i + 1]?.index ?? text.length) }));
    return chapters;
  }

  // Splits one chapter into pages of about `lines` rows of `cols` half-width units.
  // Each page keeps the character offset it starts at, so a position survives a font change.
  function paginate(text, cols = 56, lines = 20) {
    const pages = [];
    let start = 0, rows = 0, width = 0, i = 0;
    const push = end => {
      const body = text.slice(start, end);
      if (body.trim()) pages.push({ start, text: body });
      start = end; rows = 0; width = 0;
    };
    while (i < text.length) {
      const code = text.codePointAt(i), step = code > 0xffff ? 2 : 1;
      if (code === 10) {
        i += 1; rows += 1; width = 0;
        if (rows >= lines) push(i);
        continue;
      }
      const w = code > 0x2e7f ? 2 : 1;
      if (width + w > cols) {
        rows += 1; width = 0;
        if (rows >= lines) push(i);
      }
      width += w; i += step;
    }
    push(text.length);
    return pages.length ? pages : [{ start: 0, text: '' }];
  }
  const pageAt = (pages, offset) => {
    let k = 0;
    while (k + 1 < pages.length && pages[k + 1].start <= offset) k++;
    return k;
  };

  // ------------------------------------------------------------ markdown (safe subset)
  // Raw HTML stays literal text; images are never fetched; links are shown, not followed.
  function inline(parent, text, doc) {
    const re = /(!\[[^\]\n]*\]\([^)\n]*\))|(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\s][^*\n]*\*)|(\[[^\]\n]*\]\([^)\n]*\))/g;
    let at = 0, m;
    const add = (tag, value) => {
      const node = doc.createElement(tag);
      node.textContent = value;
      parent.appendChild(node);
    };
    while ((m = re.exec(text))) {
      if (m.index > at) add('span', text.slice(at, m.index));
      const t = m[0];
      if (m[1]) add('span', `[图片未加载：${/^!\[([^\]]*)\]/.exec(t)[1] || '无说明'}]`);
      else if (m[2]) add('code', t.slice(1, -1));
      else if (m[3]) add('strong', t.slice(2, -2));
      else if (m[4]) add('em', t.slice(1, -1));
      else { const [, label, url] = /^\[([^\]]*)\]\(([^)]*)\)$/.exec(t); add('span', url ? `${label}（${url}）` : label); }
      at = m.index + t.length;
    }
    if (at < text.length) add('span', text.slice(at));
  }
  function renderMarkdown(source, parent, doc = document) {
    const lines = String(source).replace(/\r\n?/g, '\n').split('\n');
    const el = (tag, host = parent) => { const n = doc.createElement(tag); host.appendChild(n); return n; };
    let para = [], list = null;
    const flush = () => {
      if (para.length) inline(el('p'), para.join(' '), doc);
      para = [];
    };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let m;
      if (/^\s*```/.test(line)) {
        flush(); list = null;
        const body = [];
        while (++i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i]);
        el('code', el('pre')).textContent = body.join('\n');
      } else if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) {
        flush(); list = null;
        inline(el('h' + m[1].length), m[2], doc);
      } else if ((m = /^\s*>\s?(.*)$/.exec(line))) {
        flush(); list = null;
        const quote = [m[1]];
        while (i + 1 < lines.length && (m = /^\s*>\s?(.*)$/.exec(lines[i + 1]))) { quote.push(m[1]); i++; }
        inline(el('blockquote'), quote.join(' '), doc);
      } else if ((m = /^\s*(?:([-*+])|\d+[.)])\s+(.*)$/.exec(line))) {
        flush();
        const tag = m[1] ? 'ul' : 'ol';
        if (!list || list.tag !== tag) list = { tag, node: el(tag) };
        inline(el('li', list.node), m[2], doc);
      } else if (!line.trim()) { flush(); list = null; }
      else { list = null; para.push(line.trim()); }
    }
    flush();
  }
  function splitSections(source) {
    const sections = [];
    let body = [], title = '开篇', fenced = false;
    const push = () => { if (body.join('').trim()) sections.push({ title, text: body.join('\n') }); body = []; };
    for (const line of String(source).replace(/\r\n?/g, '\n').split('\n')) {
      if (/^\s*```/.test(line)) fenced = !fenced;
      const m = !fenced && /^#{1,2}\s+(.*)$/.exec(line);
      if (m) { push(); title = m[1].trim(); }
      body.push(line);
    }
    push();
    return sections.length ? sections : [{ title: '全文', text: '' }];
  }

  // ------------------------------------------------------------ storage
  function createStore(factory) {
    let opening = null;
    const open = () => (opening ||= new Promise((resolve, reject) => {
      const idb = factory || globalThis.indexedDB;
      if (!idb) return reject(new Error('此浏览器不支持本地书架'));
      const req = idb.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        for (const name of ['books', 'files']) req.result.createObjectStore(name, { keyPath: 'id' });
        req.result.createObjectStore('prefs', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { opening = null; reject(req.error || new Error('无法打开书架')); };
    }));
    async function run(names, mode, work) {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(names, mode);
        let out;
        const req = work(name => tx.objectStore(name));
        if (req) req.onsuccess = () => { out = req.result; };
        tx.oncomplete = () => resolve(out);
        tx.onerror = tx.onabort = () => reject(tx.error || new Error('书架读写失败'));
      });
    }
    return Object.freeze({
      list: async () => ((await run(['books'], 'readonly', s => s('books').getAll())) || []).sort((a, b) => b.added - a.added),
      async add(file) {
        const type = typeOf(file?.name);
        if (!type) throw new Error('只支持 PDF、TXT、MD');
        if (!(file.size <= MAX_BYTES)) throw new Error('单本最大 100 MB');
        const id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        const meta = { id, name: String(file.name).slice(0, 200), type, size: file.size, added: Date.now(), pos: null };
        await run(['books', 'files'], 'readwrite', s => { s('books').put(meta); s('files').put({ id, blob: file }); });
        return meta;
      },
      file: async id => (await run(['files'], 'readonly', s => s('files').get(id)))?.blob || null,
      save: meta => run(['books'], 'readwrite', s => { s('books').put(meta); }),
      remove: id => run(['books', 'files'], 'readwrite', s => { s('books').delete(id); s('files').delete(id); }),
      prefs: () => run(['prefs'], 'readonly', s => s('prefs').get('view')),
      savePrefs: prefs => run(['prefs'], 'readwrite', s => { s('prefs').put({ ...prefs, id: 'view' }); }),
    });
  }

  // ------------------------------------------------------------ reader
  let store = createStore();
  const prefs = { theme: 'paper', size: 19 };
  let book = null;        // { meta, chapters, chapter, page, pages, url }
  let ui = null, ticket = 0, version = 0, message = '', prefsLoaded = false;
  const useStore = next => { store = next; prefsLoaded = false; };

  const make = (tag, parent, text, cls) => {
    const n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = text;
    if (cls) n.className = cls;
    parent?.appendChild(n);
    return n;
  };
  const button = (parent, text, fn, label) => {
    const b = make('button', parent, text);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    b.addEventListener('click', fn);
    return b;
  };
  const fail = error => { message = error?.message || '出错了'; version++; if (book) paintPage(); else showShelf(); };
  const savePosition = () => {
    if (!book) return Promise.resolve();
    const page = book.pages?.[book.page];
    book.meta.pos = {
      chapter: book.chapter, offset: page?.start ?? 0,
      scroll: ui?.scroller?.scrollTop || book.scroll || 0, page: book.pdfPage || 1,
    };
    book.meta.read = Date.now();
    return Promise.resolve(store.save(book.meta)).catch(() => {});
  };
  function release() {
    if (book?.url) URL.revokeObjectURL(book.url);
    if (book) book.url = null;
  }
  async function closeBook() {
    ticket++;
    await savePosition();
    release();
    book = null; version++;
  }
  async function openBook(meta) {
    const mine = ++ticket;
    if (book) { await savePosition(); release(); book = null; }
    const blob = await store.file(meta.id);
    if (mine !== ticket) return null;
    if (!blob) throw new Error('找不到这本书的内容');
    const pos = meta.pos || {};
    const next = { meta, chapter: 0, page: 0, pages: null, url: null, scroll: pos.scroll || 0, pdfPage: pos.page || 1 };
    if (meta.type === 'pdf') next.url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
    else {
      const { text, encoding } = decodeText(await blob.arrayBuffer());
      if (mine !== ticket) return null;
      next.encoding = encoding;
      next.chapters = meta.type === 'md' ? splitSections(text) : splitChapters(text);
      next.chapter = clamp(pos.chapter | 0, 0, next.chapters.length - 1);
      next.offset = pos.offset || 0;
    }
    book = next; message = ''; version++;
    showBook();
    return next;
  }

  // ------------------------------------------------------------ DOM
  const spread = () => (ui?.root?.clientWidth || 0) >= 720;
  function capacity() {
    const wide = spread();
    const w = (ui?.root?.clientWidth || 800) / (wide ? 2 : 1) - 56;
    const h = (ui?.root?.clientHeight || 600) - 120;
    return { cols: Math.max(16, Math.floor(w / (prefs.size / 2))), lines: Math.max(5, Math.floor(h / (prefs.size * 1.8))) };
  }
  function layout() {
    if (!book?.chapters || book.meta.type !== 'txt') return;
    const { cols, lines } = capacity(), key = `${book.chapter}:${cols}:${lines}`;
    if (book.layoutKey === key) return;
    const offset = book.layoutKey?.startsWith(book.chapter + ':') ? book.pages[book.page].start : (book.offset || 0);
    book.pages = paginate(book.chapters[book.chapter].text, cols, lines);
    book.page = pageAt(book.pages, offset);
    if (spread()) book.page -= book.page % 2;
    book.layoutKey = key;
  }
  function goChapter(k, atEnd = false) {
    if (!book?.chapters || k < 0 || k >= book.chapters.length) return false;
    book.chapter = k; book.offset = atEnd ? book.chapters[k].text.length : 0;
    book.layoutKey = ''; book.page = 0; book.scroll = 0;
    if (ui?.scroller) ui.scroller.scrollTop = 0;
    if (ui?.drawer) ui.drawer.hidden = true;
    paintPage(); savePosition();
    return true;
  }
  function turn(delta) {
    if (!book?.chapters || !ui && book.meta.type === 'md') return false;
    if (book.meta.type === 'md') {
      const s = ui?.scroller;
      if (s) {
        const max = s.scrollHeight - s.clientHeight;
        if (delta > 0 ? s.scrollTop < max - 4 : s.scrollTop > 4) {
          s.scrollTop = clamp(s.scrollTop + delta * s.clientHeight * 0.9, 0, max);
          book.scroll = s.scrollTop; savePosition(); version++;
          return true;
        }
      }
      return goChapter(book.chapter + delta);
    }
    layout();
    version++;                          // the wall preview follows even with the reader closed
    const next = book.page + delta * (spread() ? 2 : 1);
    if (next < 0) return goChapter(book.chapter - 1, true);
    if (next >= book.pages.length) return goChapter(book.chapter + 1);
    book.page = next;
    paintPage(); savePosition();
    return true;
  }
  const progress = () => {
    if (!book?.chapters) return 0;
    const inside = book.meta.type === 'md' ? 0 : (book.pages ? (book.page + (spread() ? 2 : 1)) / book.pages.length : 0);
    return clamp((book.chapter + Math.min(1, inside)) / book.chapters.length, 0, 1);
  };
  function setPref(patch) {
    Object.assign(prefs, patch);
    prefs.size = clamp(Math.round(prefs.size) || 19, 16, 30);
    if (!THEMES.includes(prefs.theme)) prefs.theme = 'paper';
    version++;
    Promise.resolve(store.savePrefs(prefs)).catch(() => {});
    if (ui?.root) ui.root.className = 'reader theme-' + prefs.theme;
    paintPage();
  }

  function paintPage() {
    if (!ui?.sheet || !book?.chapters) return;
    version++;
    layout();
    ui.sheet.replaceChildren();
    ui.sheet.style.fontSize = prefs.size + 'px';
    const chapter = book.chapters[book.chapter];
    if (book.meta.type === 'md') {
      renderMarkdown(chapter.text, make('div', ui.sheet, null, 'md'), document);
      ui.scroller.scrollTop = book.scroll || 0;
    } else {
      make('div', ui.sheet, book.pages[book.page]?.text || '', 'page');
      if (spread()) make('div', ui.sheet, book.pages[book.page + 1]?.text || '', 'page');
    }
    ui.bar.style.width = (progress() * 100).toFixed(1) + '%';
    ui.where.textContent = `${chapter.title} · ${Math.round(progress() * 100)}%` + (message ? ` · ${message}` : '');
  }

  function showBook() {
    if (!ui || !book) return;
    const root = ui.root;
    root.replaceChildren();
    ui.sheet = ui.scroller = ui.drawer = ui.bar = ui.where = null;
    const head = make('div', root, null, 'reader-head');
    button(head, '‹ 书架', () => { closeBook().then(showShelf, fail); });
    make('strong', head, book.meta.name);
    if (book.meta.type === 'pdf') {
      // The built-in PDF view does not report its scroll, so the reader keeps a page bookmark.
      const label = make('label', head, '书签页 ');
      const input = make('input', label);
      input.type = 'number'; input.min = '1'; input.value = String(book.pdfPage);
      const frame = make('iframe', root, null, 'reader-pdf');
      frame.title = book.meta.name;
      frame.src = book.url + '#page=' + book.pdfPage;
      input.addEventListener('change', () => {
        book.pdfPage = Math.max(1, Math.round(+input.value) || 1);
        input.value = String(book.pdfPage);
        frame.src = book.url + '#page=' + book.pdfPage;
        savePosition();
      });
      return;
    }
    button(head, '目录', () => { ui.drawer.hidden = !ui.drawer.hidden; });
    button(head, 'A−', () => setPref({ size: prefs.size - 1 }), '缩小字号');
    button(head, 'A+', () => setPref({ size: prefs.size + 1 }), '放大字号');
    for (const theme of THEMES) button(head, THEME_NAMES[theme], () => setPref({ theme }));
    const body = make('div', root, null, 'reader-body');
    button(body, '‹', () => turn(-1), '上一页').className = 'reader-turn';
    ui.scroller = make('div', body, null, 'reader-scroll');
    ui.sheet = make('div', ui.scroller, null, 'reader-sheet');
    ui.sheet.addEventListener('click', e => {
      if (book?.meta.type !== 'txt' || globalThis.getSelection?.()?.toString()) return;
      const box = ui.sheet.getBoundingClientRect();
      turn(e.clientX < box.left + box.width / 2 ? -1 : 1);
    });
    ui.scroller.addEventListener('scroll', () => { if (book?.meta.type === 'md') book.scroll = ui.scroller.scrollTop; });
    button(body, '›', () => turn(1), '下一页').className = 'reader-turn';
    ui.drawer = make('nav', body, null, 'reader-drawer');
    ui.drawer.hidden = true;
    book.chapters.forEach((c, i) => button(ui.drawer, c.title, () => goChapter(i)));
    const foot = make('div', root, null, 'reader-foot');
    ui.bar = make('i', make('div', foot, null, 'reader-progress'));
    ui.where = make('small', foot);
    paintPage();
  }

  const mb = n => (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB';
  async function showShelf() {
    if (!ui) return;
    const mine = ++ticket, host = ui;
    const books = await store.list();
    if (mine !== ticket || ui !== host || book) return;
    const root = host.root;
    root.replaceChildren();
    host.sheet = host.scroller = host.drawer = host.bar = host.where = null;
    const head = make('div', root, null, 'reader-head');
    button(head, '‹ 书房', () => host.onBack?.());
    make('strong', head, '本地书架');
    const pick = make('input', head);
    pick.type = 'file'; pick.accept = '.pdf,.txt,.md'; pick.multiple = true;
    pick.setAttribute('aria-label', '添加书籍');
    pick.addEventListener('change', async () => {
      const files = [...(pick.files || [])];
      pick.value = '';
      message = '';
      for (const file of files) {
        try { await store.add(file); } catch (error) { message = `${file.name}：${error?.message || '添加失败'}`; }
      }
      version++;
      showShelf().catch(fail);
    });
    const used = books.reduce((n, b) => n + (b.size || 0), 0);
    const note = make('p', root, `书籍仅保存在本机 · 已用 ${mb(used)} · 单本最大 100 MB`, 'reader-note');
    globalThis.navigator?.storage?.estimate?.().then(e => {
      if (e?.quota) note.textContent += ` · 可用空间约 ${mb(Math.max(0, e.quota - (e.usage || 0)))}`;
    }).catch(() => {});
    if (message) make('p', root, message, 'reader-note').setAttribute('role', 'alert');
    const list = make('ul', root, null, 'reader-list');
    if (!books.length) make('li', list, '书架还是空的。点上面的「选择文件」添加 PDF、TXT 或 MD。');
    for (const meta of books) {
      const row = make('li', list);
      button(row, meta.name, () => { openBook(meta).catch(fail); });
      make('small', row, `${meta.type.toUpperCase()} · ${mb(meta.size)}`);
      button(row, '删除', () => {
        if (globalThis.confirm && !globalThis.confirm(`从书架删除《${meta.name}》？`)) return;
        Promise.resolve(store.remove(meta.id)).then(showShelf).catch(fail);
      }, '删除 ' + meta.name);
    }
  }

  async function mount(root, options = {}) {
    ui = { root, onBack: options.onBack };
    message = '';
    if (!prefsLoaded) {
      try { const saved = await store.prefs(); if (saved) Object.assign(prefs, { theme: saved.theme, size: saved.size }); prefsLoaded = true; }
      catch {}
    }
    if (!ui || ui.root !== root) return;
    root.className = 'reader theme-' + prefs.theme;
    if (book) {
      if (book.meta.type === 'pdf' && !book.url) return openBook(book.meta).catch(fail);
      showBook();
    } else await showShelf().catch(fail);
  }
  // Leaves the DOM but keeps the text in memory for the wall preview. A PDF blob URL is revoked.
  function unmount() {
    ticket++;
    savePosition();
    release();
    ui?.root?.replaceChildren();
    ui = null; version++;
  }
  function key(code) {
    if (!book) return false;
    if (code === 'ArrowRight' || code === 'PageDown') return turn(1);
    if (code === 'ArrowLeft' || code === 'PageUp') return turn(-1);
    if (code !== 'ArrowUp' && code !== 'ArrowDown') return false;
    const delta = code === 'ArrowDown' ? 1 : -1, scroller = ui?.scroller;
    if (scroller && book.meta.type !== 'pdf' && scroller.scrollHeight > scroller.clientHeight + 4) {
      scroller.scrollTop += delta * 260;
      if (book.meta.type === 'md') { book.scroll = scroller.scrollTop; savePosition(); version++; }
      return true;
    }
    // A paged book has nothing to scroll: the arrow turns the page.
    return book.meta.type === 'txt' && turn(delta);
  }
  function closeDrawer() {
    if (!ui?.drawer || ui.drawer.hidden) return false;
    ui.drawer.hidden = true;
    return true;
  }
  function resize() { if (book?.meta.type === 'txt') paintPage(); }

  // The page on the 3D wall while the player walks around.
  function renderWallPreview(canvas) {
    const g = canvas?.getContext?.('2d');
    if (!g) return false;
    const W = canvas.width, H = canvas.height, [paper, ink] = INK[prefs.theme];
    g.fillStyle = paper; g.fillRect(0, 0, W, H);
    g.fillStyle = ink; g.textBaseline = 'top'; g.textAlign = 'center';
    if (!book || book.meta.type === 'pdf') {
      g.font = '700 60px Georgia, "Songti SC", serif';
      g.fillText(book ? book.meta.name.replace(/\.pdf$/i, '').slice(0, 22) : '书房 · 团子藏书', W / 2, H * 0.38);
      g.font = '32px Georgia, "Songti SC", serif';
      g.fillText(book ? `PDF · 书签第 ${book.pdfPage} 页` : '走近书桌按 E，翻开一本书', W / 2, H * 0.56);
      return true;
    }
    const chapter = book.chapters[book.chapter];
    const start = book.meta.type === 'md' ? 0 : (book.pages?.[book.page]?.start ?? book.offset ?? 0);
    g.font = '700 38px "Songti SC", Georgia, serif';
    g.fillText(chapter.title.slice(0, 24), W / 2, 36);
    g.textAlign = 'left';
    g.font = '28px "Songti SC", Georgia, serif';
    let y = 106;
    for (const para of chapter.text.slice(start, start + 900).split('\n')) {
      let line = '';
      for (const ch of para) {
        if (g.measureText(line + ch).width > W - 120 && line) {
          g.fillText(line, 60, y); y += 44; line = '';
          if (y > H - 70) return true;
        }
        line += ch;
      }
      if (line) { g.fillText(line, 60, y); y += 44; }
      if (y > H - 70) break;
    }
    return true;
  }

  return Object.freeze({
    MAX_BYTES, decodeText, splitChapters, splitSections, paginate, pageAt, renderMarkdown, createStore, useStore,
    mount, unmount, openBook, closeBook, hasBook: () => !!book, turn, goChapter, setPref, key, closeDrawer, resize, renderWallPreview,
    get version() { return version; },
    state: () => ({ book: book && { id: book.meta.id, type: book.meta.type, chapter: book.chapter, page: book.page,
      url: book.url, encoding: book.encoding || '' }, theme: prefs.theme, size: prefs.size }),
  });
})();
if (typeof window !== 'undefined') window.houseStudyReader = houseStudyReader;
