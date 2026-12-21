/* Notebook J · 客户端交互
   夜读台灯 · 纸张与字体 · ⌘K 搜索 · 随便翻一篇 · 旧链接兼容 · 工具筛选 · 阅读进度与续读
   代码与公式复制 · 看大图 · 键盘快捷键 · 邮箱组装 · 目录高亮 · 联机状态
   全部使用安全的 DOM API（createElement / textContent），从不拼接 HTML 字符串。 */
'use strict';

(() => {
  const $ = (sel, scope = document) => scope.querySelector(sel);
  const $$ = (sel, scope = document) => Array.from(scope.querySelectorAll(sel));
  const root = document.documentElement;
  const THEME_KEY = 'nbj-theme';
  const READER_KEY = 'nbj-reader';
  const PROGRESS_KEY = 'nbj-progress';
  const reduceMotion = Boolean(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const scrollBehavior = reduceMotion ? 'auto' : 'smooth';

  function el(tag, props, children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'className') node.className = value;
        else if (key === 'text') node.textContent = value;
        else node.setAttribute(key, value === true ? '' : String(value));
      }
    }
    if (children) for (const child of children) if (child) node.append(child);
    return node;
  }

  const storage = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* 隐私模式下忽略 */ } },
    remove(key) { try { localStorage.removeItem(key); } catch { /* 忽略 */ } },
    json(key) {
      try {
        const value = JSON.parse(localStorage.getItem(key) || 'null');
        return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
      } catch { return {}; }
    },
  };

  /* ---------- 小提示条 ---------- */
  const toastNode = $('[data-toast]');
  let toastTimer = 0;
  let toastGapTimer = 0;
  let currentToast = null;
  let persistScroll = null;
  const toastQueue = [];

  function scrollFraction() {
    const total = document.documentElement.scrollHeight - window.innerHeight;
    return total > 0 ? window.scrollY / total : 0;
  }
  function stopPersistWatch() {
    if (persistScroll) { window.removeEventListener('scroll', persistScroll); persistScroll = null; }
  }
  function showToast(t) {
    currentToast = t;
    stopPersistWatch();
    const parts = [el('span', { text: t.message })];
    if (t.action) {
      const btn = el('button', { type: 'button', className: 'toast-action', text: t.action.label });
      btn.addEventListener('click', () => { dismissToast(); t.action.run(); });
      parts.push(btn);
    }
    toastNode.replaceChildren(...parts);
    requestAnimationFrame(() => { if (currentToast === t) toastNode.classList.add('is-on'); });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(dismissToast, t.persist ? 8000 : (t.action ? 9000 : 2400));
    if (t.persist) {
      persistScroll = () => { if (scrollFraction() > 0.25) dismissToast(); };
      window.addEventListener('scroll', persistScroll, { passive: true });
    }
  }
  function dismissToast() {
    if (!currentToast) return;
    currentToast = null;
    clearTimeout(toastTimer);
    toastTimer = 0;
    stopPersistWatch();
    toastNode.classList.remove('is-on');
    if (toastQueue.length) {
      clearTimeout(toastGapTimer);
      toastGapTimer = setTimeout(() => {
        toastGapTimer = 0;
        const next = toastQueue.shift();
        if (next && !currentToast) showToast(next);
      }, 260);
    }
  }
  function toast(message, opts) {
    if (!toastNode) return;
    const action = opts && opts.label ? { label: opts.label, run: opts.run } : null;
    const t = { message, action, persist: Boolean(opts && opts.persist) };
    if (currentToast && currentToast.persist) {
      if (toastQueue.length < 2) toastQueue.push(t);
      return;
    }
    clearTimeout(toastGapTimer);
    toastGapTimer = 0;
    showToast(t);
  }
  if (toastNode) toastNode.addEventListener('click', () => { if (currentToast && currentToast.persist) dismissToast(); });

  /* ---------- 复制 ---------- */
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise((resolve, reject) => {
      const area = el('textarea', { readonly: true, 'aria-hidden': 'true' });
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      try { document.execCommand('copy') ? resolve() : reject(new Error('copy failed')); }
      catch (error) { reject(error); }
      finally { area.remove(); }
    });
  }
  function flash(btn, text, ok) {
    const original = btn.dataset.label || btn.textContent;
    btn.dataset.label = original;
    btn.textContent = text;
    btn.classList.toggle('is-done', ok);
    clearTimeout(btn._timer);
    btn._timer = setTimeout(() => { btn.textContent = original; btn.classList.remove('is-done'); }, 1600);
  }

  /* ---------- 夜读台灯 ---------- */
  function systemTheme() {
    return window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function storedTheme() {
    const t = storage.get(THEME_KEY);
    return t === 'light' || t === 'dark' ? t : null;
  }
  function applyTheme(theme) {
    root.dataset.theme = theme;
    const label = theme === 'dark' ? '关掉台灯，换回白天的纸（T）' : '打开台灯，切换到夜读模式（T）';
    for (const btn of $$('[data-theme-toggle]')) {
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
  }
  function toggleTheme() {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    storage.set(THEME_KEY, next);
  }
  applyTheme(storedTheme() || root.dataset.theme || systemTheme());
  for (const btn of $$('[data-theme-toggle]')) btn.addEventListener('click', toggleTheme);
  if (window.matchMedia) {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { if (!storedTheme()) applyTheme(systemTheme()); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
  }

  /* ---------- 弹窗通用 ---------- */
  function openDialog(d) {
    if (!d || d.open) return;
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
  }
  function closeDialog(d) {
    if (!d || !d.open) return;
    if (typeof d.close === 'function') d.close();
    else d.removeAttribute('open');
  }
  for (const d of $$('dialog')) {
    d.addEventListener('click', event => {
      if (event.target !== d) return;
      const r = d.getBoundingClientRect();
      const inside = event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
      if (!inside) closeDialog(d);
    });
  }
  for (const btn of $$('[data-dialog-close]')) btn.addEventListener('click', () => closeDialog(btn.closest('dialog')));
  const keysDialog = $('#keys-dialog');
  for (const btn of $$('[data-keys-open]')) btn.addEventListener('click', () => openDialog(keysDialog));

  /* ---------- 搜索 ---------- */
  const dialog = $('#search-dialog');
  const input = $('#search-input');
  const list = $('#search-results');
  let index = null;
  let loading = null;
  let results = [];
  let active = -1;

  const tabHue = new Map();
  for (const tab of $$('.tabs .tab')) {
    const m = /\bhue-(\d)\b/.exec(tab.className);
    const href = tab.getAttribute('href');
    if (!m || !href) continue;
    const path = new URL(href, location.href).pathname.replace(/\/+$/, '') || '/';
    tabHue.set(path, 'hue-' + m[1]);
  }
  function hueClassFor(item) {
    const path = String(item.url || '').replace(/\/+$/, '') || '/';
    return tabHue.get(path)
      || tabHue.get('/notes/category/' + item.category)
      || 'hue-' + (Number.isInteger(item.hue) ? item.hue : 4);
  }
  function recentItems(data) {
    const history = storage.json(PROGRESS_KEY);
    const slugs = Object.keys(history)
      .filter(k => history[k] && typeof history[k].t === 'number')
      .sort((a, b) => history[b].t - history[a].t);
    if (!slugs.length) return data.slice(0, 5);
    const bySlug = new Map();
    for (const item of data) {
      const key = item.slug || String(item.url || '').replace(/\/+$/, '').split('/').pop();
      if (key && !bySlug.has(key)) bySlug.set(key, item);
    }
    const recent = [];
    for (const slug of slugs) {
      const item = bySlug.get(slug);
      if (item) recent.push(item);
      if (recent.length === 5) break;
    }
    return recent.length ? recent : data.slice(0, 5);
  }

  function loadIndex() {
    if (index) return Promise.resolve(index);
    if (!loading) {
      loading = fetch('/search-index.json', { credentials: 'same-origin' })
        .then(res => (res.ok ? res.json() : []))
        .then(data => {
          index = (Array.isArray(data) ? data : []).map(item => ({
            ...item,
            _title: String(item.title || '').toLowerCase(),
            _tags: (item.tags || []).join(' ').toLowerCase(),
            _cat: (String(item.categoryName || '') + ' ' + String(item.category || '')).toLowerCase(),
            _summary: String(item.summary || '').toLowerCase(),
            _text: String(item.text || '').toLowerCase(),
          }));
          return index;
        })
        .catch(() => { loading = null; return []; });
    }
    return loading;
  }

  function scoreItem(item, terms) {
    let score = 0;
    for (const term of terms) {
      let s = 0;
      if (item._title.includes(term)) s += item._title.startsWith(term) ? 12 : 8;
      if (item._tags.includes(term)) s += 5;
      if (item._cat.includes(term)) s += 3;
      if (item._summary.includes(term)) s += 2;
      if (item._text.includes(term)) s += 1;
      if (!s) return 0;
      score += s;
    }
    return score;
  }

  // 只有关键词出现在正文里（而不在标题里）时才给一小段原文
  function snippetFor(item, terms) {
    const source = String(item.text || '');
    const lower = source.toLowerCase();
    for (const term of terms) {
      const at = lower.indexOf(term);
      if (at >= 0 && !item._title.includes(term)) {
        const start = Math.max(0, at - 16);
        return (start > 0 ? '…' : '') + source.slice(start, at + term.length + 36).replace(/\s+/g, ' ') + '…';
      }
    }
    return '';
  }

  function highlightInto(node, text, terms) {
    const lower = text.toLowerCase();
    const marks = [];
    for (const term of terms) {
      if (!term) continue;
      let from = 0;
      let at;
      while ((at = lower.indexOf(term, from)) >= 0) {
        marks.push([at, at + term.length]);
        from = at + term.length;
      }
    }
    marks.sort((a, b) => a[0] - b[0]);
    let pos = 0;
    for (const [start, end] of marks) {
      if (start < pos) continue;
      if (start > pos) node.append(document.createTextNode(text.slice(pos, start)));
      node.append(el('mark', { text: text.slice(start, end) }));
      pos = end;
    }
    if (pos < text.length) node.append(document.createTextNode(text.slice(pos)));
  }

  function setActive(i) {
    const items = $$('li[role="option"]', list);
    if (!items.length) { active = -1; return; }
    active = (i + items.length) % items.length;
    items.forEach((li, n) => li.setAttribute('aria-selected', n === active ? 'true' : 'false'));
    const current = items[active];
    input.setAttribute('aria-activedescendant', current.id);
    current.scrollIntoView({ block: 'nearest' });
  }

  function render(query) {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const data = index || [];
    if (!terms.length) {
      results = recentItems(data);
    } else {
      results = data
        .map(item => ({ item, score: scoreItem(item, terms) }))
        .filter(r => r.score > 0)
        .sort((a, b) => b.score - a.score || String(b.item.date).localeCompare(String(a.item.date)))
        .slice(0, 12)
        .map(r => r.item);
    }
    list.replaceChildren();
    input.removeAttribute('aria-activedescendant');
    if (!results.length) {
      list.append(el('li', { className: 'search-empty', role: 'presentation', text: terms.length ? '没有找到。' : '加载中…' }));
      active = -1;
      return;
    }
    if (!terms.length) list.append(el('li', { className: 'search-empty is-label', role: 'presentation', text: '最近' }));
    results.forEach((item, n) => {
      const hueClass = hueClassFor(item);
      const title = el('span', { className: 'r-title' });
      highlightInto(title, String(item.title || ''), terms);
      const meta = [item.categoryName, item.updated || item.date].filter(Boolean).join(' · ');
      const snip = snippetFor(item, terms);
      let snippet = null;
      if (snip) {
        snippet = el('span', { className: 'r-snippet' });
        highlightInto(snippet, snip, terms);
      }
      const link = el('a', { href: item.url, tabindex: '-1', className: hueClass }, [
        el('span', { className: 'r-dot', 'aria-hidden': 'true' }),
        title,
        el('span', { className: 'r-meta', text: meta }),
        snippet,
      ]);
      const li = el('li', { role: 'option', id: 'search-opt-' + n, 'aria-selected': 'false', className: hueClass }, [link]);
      li.addEventListener('mousemove', () => { if (active !== n) setActive(n); });
      list.append(li);
    });
    setActive(0);
  }

  function openSearch() {
    if (!dialog || !input) return;
    openDialog(dialog);
    input.select();
    input.focus();
    loadIndex().then(() => render(input.value));
  }
  function closeSearch() { closeDialog(dialog); }

  if (dialog && input && list) {
    for (const btn of $$('[data-search-open]')) btn.addEventListener('click', openSearch);
    for (const btn of $$('[data-search-close]')) btn.addEventListener('click', closeSearch);
    input.addEventListener('input', () => render(input.value));
    input.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown') { event.preventDefault(); setActive(active + 1); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(active - 1); }
      else if (event.key === 'Enter') {
        const item = results[active];
        if (item && !event.isComposing) { event.preventDefault(); location.href = item.url; }
      } else if (event.key === 'Escape') { event.preventDefault(); closeSearch(); }
    });
    const prefetch = () => { loadIndex(); };
    for (const btn of $$('[data-search-open], [data-random-note]')) {
      btn.addEventListener('pointerenter', prefetch, { once: true });
      btn.addEventListener('focus', prefetch, { once: true });
    }
  }

  /* ---------- 随便翻一篇 ---------- */
  function randomNote() {
    loadIndex().then(all => {
      const here = location.pathname.replace(/\/+$/, '');
      const pool = all.filter(item => item.url !== here);
      const pick = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
      if (!pick) { toast('本子里暂时没有别的笔记了。'); return; }
      toast('翻到了：' + pick.title);
      setTimeout(() => { location.href = pick.url; }, reduceMotion ? 0 : 420);
    });
  }
  for (const btn of $$('[data-random-note]')) btn.addEventListener('click', randomNote);

  /* ---------- 纸张与字体 ---------- */
  const PREF_DEFAULTS = { paper: 'dots', font: 'sans', size: 'm', leading: 'normal' };
  const panel = $('#reader-panel');
  const readerToggles = $$('[data-reader-toggle]');

  function currentPrefs() {
    const prefs = {};
    for (const [key, def] of Object.entries(PREF_DEFAULTS)) prefs[key] = root.dataset[key] || def;
    return prefs;
  }
  function syncPrefButtons() {
    const prefs = currentPrefs();
    for (const btn of $$('[data-pref]')) btn.setAttribute('aria-pressed', String(prefs[btn.dataset.pref] === btn.dataset.value));
  }
  function applyPrefs(prefs, save) {
    for (const [key, def] of Object.entries(PREF_DEFAULTS)) {
      const value = prefs[key];
      if (value && value !== def) root.dataset[key] = value;
      else delete root.dataset[key];
    }
    syncPrefButtons();
    if (!save) return;
    const saved = {};
    for (const key of Object.keys(PREF_DEFAULTS)) if (root.dataset[key]) saved[key] = root.dataset[key];
    if (Object.keys(saved).length) storage.set(READER_KEY, JSON.stringify(saved));
    else storage.remove(READER_KEY);
  }
  function setPanel(open) {
    if (!panel) return;
    panel.hidden = !open;
    for (const btn of readerToggles) btn.setAttribute('aria-expanded', String(open));
    if (open) {
      const first = $('[aria-pressed="true"]', panel) || $('button', panel);
      if (first) first.focus();
    }
  }
  if (panel) {
    syncPrefButtons();
    for (const btn of readerToggles) btn.addEventListener('click', () => setPanel(panel.hidden));
    for (const btn of $$('[data-reader-close]', panel)) btn.addEventListener('click', () => { setPanel(false); if (readerToggles[0]) readerToggles[0].focus(); });
    for (const btn of $$('[data-pref]', panel)) {
      btn.addEventListener('click', () => {
        const prefs = currentPrefs();
        prefs[btn.dataset.pref] = btn.dataset.value;
        applyPrefs(prefs, true);
      });
    }
    const reset = $('[data-pref-reset]', panel);
    if (reset) reset.addEventListener('click', () => { applyPrefs(PREF_DEFAULTS, true); toast('已恢复默认的纸张与字体'); });
    document.addEventListener('click', event => {
      if (panel.hidden) return;
      if (panel.contains(event.target) || readerToggles.some(btn => btn.contains(event.target))) return;
      setPanel(false);
    });
  }

  /* ---------- 旧链接兼容：/notes?category=x → 分类页；?tag=x → 打开搜索 ---------- */
  if (/^\/notes\/?$/.test(location.pathname)) {
    const params = new URLSearchParams(location.search);
    let cat = params.get('category') || '';
    if (!cat && location.hash.startsWith('#cat-')) cat = decodeURIComponent(location.hash.slice(5));
    const tag = params.get('tag') || '';
    if (/^[a-z0-9][a-z0-9-]*$/.test(cat) && $('a[href="/notes/category/' + cat + '"]')) {
      location.replace('/notes/category/' + cat);
    } else if (tag && input) {
      history.replaceState(null, '', location.pathname);
      input.value = tag;
      openSearch();
    }
  }

  /* ---------- 工具箱筛选 ---------- */
  const toolFilter = $('[data-tool-filter]');
  if (toolFilter) {
    const groups = $$('[data-tool-group]');
    const empty = $('[data-tool-empty]');
    toolFilter.addEventListener('input', () => {
      const words = toolFilter.value.toLowerCase().split(/\s+/).filter(Boolean);
      let shown = 0;
      for (const group of groups) {
        let n = 0;
        for (const card of $$('[data-tool-card]', group)) {
          const ok = words.every(w => (card.dataset.text || '').includes(w));
          card.hidden = !ok;
          if (ok) n++;
        }
        group.hidden = n === 0;
        shown += n;
      }
      if (empty) empty.hidden = shown !== 0;
    });
  }

  /* ---------- 代码与公式复制 ---------- */
  for (const btn of $$('.code-copy')) {
    btn.addEventListener('click', () => {
      const code = btn.closest('.code-block')?.querySelector('pre code');
      if (!code) return;
      copyText(code.textContent.replace(/\n$/, ''))
        .then(() => flash(btn, '已复制 ✓', true))
        .catch(() => flash(btn, '复制失败，请手动选择', false));
    });
  }
  for (const block of $$('.math-block[data-tex]')) {
    const tex = block.getAttribute('data-tex') || '';
    if (!tex.trim()) continue;
    const btn = el('button', { type: 'button', className: 'math-copy', text: '复制 LaTeX', 'aria-label': '复制这条公式的 LaTeX 源码' });
    btn.addEventListener('click', () => {
      copyText(tex).then(() => flash(btn, '已复制 ✓', true)).catch(() => flash(btn, '复制失败', false));
    });
    block.append(btn);
  }
  for (const anchor of $$('.prose .heading-anchor')) {
    anchor.addEventListener('click', () => {
      const url = location.origin + location.pathname + anchor.getAttribute('href');
      copyText(url).then(() => toast('已复制这一节的链接')).catch(() => { /* 复制失败时仍然正常跳转 */ });
    });
  }

  /* ---------- 看大图 ---------- */
  const lightbox = $('#lightbox');
  if (lightbox) {
    const big = $('[data-lightbox-img]', lightbox);
    const caption = $('[data-lightbox-caption]', lightbox);
    for (const pic of $$('.prose img')) {
      if (pic.closest('a')) continue;
      pic.tabIndex = 0;
      pic.setAttribute('role', 'button');
      pic.setAttribute('aria-label', '放大查看：' + (pic.alt || '图片'));
      const open = () => {
        big.src = pic.currentSrc || pic.src;
        big.alt = pic.alt || '';
        caption.textContent = pic.alt || pic.title || '';
        openDialog(lightbox);
      };
      pic.addEventListener('click', open);
      pic.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); }
      });
    }
  }

  /* ---------- 邮箱（运行时组装，源码中不出现完整地址） ---------- */
  for (const card of $$('[data-email-user][data-email-domain]')) {
    const user = card.getAttribute('data-email-user') || '';
    const domain = card.getAttribute('data-email-domain') || '';
    if (!user || !domain) continue;
    const addr = user + '\u0040' + domain;
    const out = $('[data-email-out]', card);
    if (out) out.textContent = addr;
    const copyBtn = $('[data-email-copy]', card);
    if (copyBtn) {
      copyBtn.disabled = false;
      copyBtn.addEventListener('click', () => {
        copyText(addr).then(() => flash(copyBtn, '已复制 ✓', true)).catch(() => flash(copyBtn, '复制失败', false));
      });
    }
    const mailBtn = $('[data-email-write]', card);
    if (mailBtn) {
      mailBtn.disabled = false;
      mailBtn.addEventListener('click', () => { location.href = 'mailto:' + addr; });
    }
  }

  /* ---------- 目录高亮 ---------- */
  const tocLinks = $$('.toc a[href^="#"], .toc-mobile a[href^="#"]');
  if (tocLinks.length && 'IntersectionObserver' in window) {
    const headings = $$('.prose h2[id], .prose h3[id]');
    const byId = new Map();
    for (const link of tocLinks) {
      const id = decodeURIComponent(link.getAttribute('href').slice(1));
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(link);
    }
    const visible = new Set();
    const mark = id => {
      for (const link of tocLinks) link.classList.remove('is-active');
      for (const link of byId.get(id) || []) link.classList.add('is-active');
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target.id); else visible.delete(entry.target.id);
      }
      const first = headings.find(h => visible.has(h.id));
      if (first) { mark(first.id); return; }
      let last = null;
      for (const h of headings) if (h.getBoundingClientRect().top < 120) last = h;
      if (last) mark(last.id);
    }, { rootMargin: '-24px 0px -65% 0px', threshold: 0 });
    headings.forEach(h => observer.observe(h));
  }
  const mobileToc = $('.toc-mobile');
  if (mobileToc) {
    for (const link of $$('a', mobileToc)) link.addEventListener('click', () => { mobileToc.open = false; });
  }

  /* ---------- 阅读进度：顶部细线、目录百分比、记住读到哪里 ---------- */
  const slug = document.body.dataset.slug;
  const noteEl = $('.note');
  if (slug && noteEl) {
    const bar = $('[data-read-bar]');
    const meter = $('[data-read-meter]');
    const pctNodes = $$('[data-read-pct]');
    const saved = storage.json(PROGRESS_KEY)[slug];
    const resumeAt = saved && typeof saved.p === 'number' ? saved.p : 0;
    let maxRatio = saved && typeof saved.m === 'number' ? saved.m : 0;
    let ratio = 0;
    let ticking = false;
    let dirty = false;

    const measure = () => {
      const rect = noteEl.getBoundingClientRect();
      const total = noteEl.offsetHeight - window.innerHeight;
      if (total <= 0) return 1;
      return Math.min(1, Math.max(0, -rect.top / total));
    };
    const paint = () => {
      ticking = false;
      ratio = measure();
      const scale = 'scaleX(' + ratio.toFixed(4) + ')';
      if (bar) bar.style.transform = scale;
      if (meter) meter.style.transform = scale;
      const pct = Math.round(ratio * 100) + '%';
      for (const node of pctNodes) node.textContent = pct;
      if (ratio > maxRatio) maxRatio = ratio;
      dirty = true;
    };
    const save = () => {
      if (!dirty) return;
      dirty = false;
      const map = storage.json(PROGRESS_KEY);
      map[slug] = { p: Math.round(ratio * 1000) / 1000, m: Math.round(maxRatio * 1000) / 1000, t: Date.now() };
      const keys = Object.keys(map);
      if (keys.length > 300) {
        keys.sort((a, b) => ((map[a] && map[a].t) || 0) - ((map[b] && map[b].t) || 0))
          .slice(0, keys.length - 300)
          .forEach(k => { delete map[k]; });
      }
      storage.set(PROGRESS_KEY, JSON.stringify(map));
    };
    const schedule = () => { if (!ticking) { ticking = true; requestAnimationFrame(paint); } };
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });
    setInterval(save, 1500);
    paint();

    // 上次没读完：给一个「接着读」的小提示（浏览器自己恢复了位置时就不打扰）
    if (resumeAt > 0.05 && resumeAt < 0.95 && !location.hash) {
      setTimeout(() => {
        if (measure() > resumeAt - 0.04) return;
        toast('上次读到 ' + Math.round(resumeAt * 100) + '%', {
          persist: true,
          label: '接着读 →',
          run: () => {
            const rect = noteEl.getBoundingClientRect();
            const total = noteEl.offsetHeight - window.innerHeight;
            window.scrollTo({ top: window.scrollY + rect.top + resumeAt * total, behavior: scrollBehavior });
          },
        });
      }, 500);
    }
  }

  /* 笔记卡片上的阅读状态：读完盖章，读了一半画进度线 */
  const progressCards = $$('[data-note-card][data-slug]');
  if (progressCards.length) {
    const map = storage.json(PROGRESS_KEY);
    for (const card of progressCards) {
      const entry = map[card.dataset.slug];
      if (!entry || typeof entry.m !== 'number') continue;
      if (entry.m >= 0.9) card.classList.add('is-done');
      else if (entry.m > 0.03) {
        card.classList.add('is-started');
        card.style.setProperty('--read', String(entry.m));
      }
    }
  }

  /* ---------- 索引签：窄屏时当前签滚入视野，溢出边缘渐隐 ---------- */
  const tabs = $('.tabs');
  if (tabs) {
    let edgeRaf = 0;
    const paintEdges = () => {
      edgeRaf = 0;
      const max = tabs.scrollWidth - tabs.clientWidth;
      if (max <= 1) {
        if (tabs.hasAttribute('data-overflow')) tabs.removeAttribute('data-overflow');
        return;
      }
      const next = tabs.scrollLeft <= 1 ? 'end' : tabs.scrollLeft >= max - 1 ? 'start' : 'both';
      if (tabs.dataset.overflow !== next) tabs.dataset.overflow = next;
    };
    const scheduleEdges = () => { if (!edgeRaf) edgeRaf = requestAnimationFrame(paintEdges); };
    requestAnimationFrame(() => {
      paintEdges();
      if (tabs.scrollWidth > tabs.clientWidth + 1) {
        const currentTab = $('.tab[aria-current="page"]', tabs);
        if (currentTab) currentTab.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'auto' });
        paintEdges();
      }
    });
    tabs.addEventListener('scroll', scheduleEdges, { passive: true });
    window.addEventListener('resize', scheduleEdges, { passive: true });
  }

  /* ---------- 回到顶部 ---------- */
  const toTop = $('[data-to-top]');
  if (toTop) {
    const update = () => toTop.classList.toggle('is-on', window.scrollY > 700);
    window.addEventListener('scroll', update, { passive: true });
    update();
    toTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: scrollBehavior }));
  }

  /* ---------- 键盘快捷键 ---------- */
  document.addEventListener('keydown', event => {
    const key = String(event.key || '');
    const target = event.target;
    const typing = target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    if ((event.metaKey || event.ctrlKey) && !event.altKey && key.toLowerCase() === 'k') {
      event.preventDefault();
      if (dialog && dialog.open) closeSearch(); else openSearch();
      return;
    }
    if (key === 'Escape' && panel && !panel.hidden) {
      setPanel(false);
      if (readerToggles[0]) readerToggles[0].focus();
      return;
    }
    if (typing || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
    if (document.querySelector('dialog[open]')) return;
    if (key === '/') { event.preventDefault(); openSearch(); }
    else if (key === '?') { event.preventDefault(); openDialog(keysDialog); }
    else if (key === 't' || key === 'T') toggleTheme();
    else if (key === 'r' || key === 'R') randomNote();
    else if ((key === 'a' || key === 'A') && panel) setPanel(panel.hidden);
    else if (key === '[' || key === ']') {
      const link = $(key === '[' ? '[data-nav-prev]' : '[data-nav-next]');
      if (link) location.href = link.href;
    }
  });

  /* ---------- 联机服务状态 ---------- */
  const healthNodes = $$('[data-health]');
  if (healthNodes.length) {
    const set = (state, text) => {
      for (const node of healthNodes) { node.dataset.state = state; node.textContent = text; }
    };
    const controller = 'AbortController' in window ? new AbortController() : null;
    const timer = setTimeout(() => controller && controller.abort(), 4000);
    fetch('/healthz', { cache: 'no-store', signal: controller ? controller.signal : undefined })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (data && data.ok) set('online', '联机服务在线');
        else set('offline', '静态浏览模式');
      })
      .catch(() => set('offline', '静态浏览模式'))
      .finally(() => clearTimeout(timer));
  }
})();
