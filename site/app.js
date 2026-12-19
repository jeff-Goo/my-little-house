/* Notebook J · 客户端交互
   主题切换 · ⌘K 搜索 · 笔记筛选 · 代码复制 · 邮箱组装 · 目录高亮 · 联机状态
   全部使用安全的 DOM API（createElement / textContent），从不拼接 HTML 字符串。 */
'use strict';

(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const root = document.documentElement;
  const THEME_KEY = 'nbj-theme';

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

  /* ---------- 主题切换 ---------- */
  function systemTheme() {
    return window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function storedTheme() {
    try {
      const t = localStorage.getItem(THEME_KEY);
      return t === 'light' || t === 'dark' ? t : null;
    } catch { return null; }
  }
  function applyTheme(theme) {
    root.dataset.theme = theme;
    for (const btn of $$('[data-theme-toggle]')) {
      btn.setAttribute('aria-label', theme === 'dark' ? '切换到浅色模式' : '切换到深色模式');
      btn.setAttribute('title', theme === 'dark' ? '切换到浅色模式' : '切换到深色模式');
    }
  }
  applyTheme(storedTheme() || root.dataset.theme || systemTheme());
  for (const btn of $$('[data-theme-toggle]')) {
    btn.addEventListener('click', () => {
      const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem(THEME_KEY, next); } catch { /* 隐私模式下忽略 */ }
    });
  }
  if (window.matchMedia) {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { if (!storedTheme()) applyTheme(systemTheme()); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
  }

  /* ---------- 搜索 ---------- */
  const dialog = $('#search-dialog');
  const input = $('#search-input');
  const list = $('#search-results');
  let index = null;
  let loading = null;
  let results = [];
  let active = -1;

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

  function snippetFor(item, terms) {
    const source = String(item.text || '');
    const lower = source.toLowerCase();
    for (const term of terms) {
      const at = lower.indexOf(term);
      if (at >= 0 && !item._title.includes(term) && !item._summary.includes(term)) {
        const start = Math.max(0, at - 24);
        return (start > 0 ? '…' : '') + source.slice(start, at + term.length + 60).replace(/\s+/g, ' ') + '…';
      }
    }
    return String(item.summary || '');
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
      results = data.slice(0, 8);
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
      list.append(el('li', { className: 'search-empty', role: 'presentation', text: terms.length ? '没有找到相关笔记，换个关键词试试。' : '索引加载中…' }));
      active = -1;
      return;
    }
    if (!terms.length) list.append(el('li', { className: 'search-empty', role: 'presentation', text: '最近的笔记' }));
    results.forEach((item, n) => {
      const title = el('span', { className: 'r-title' });
      highlightInto(title, String(item.title || ''), terms);
      const metaBits = [item.categoryName, item.updated ? '更新于 ' + item.updated : item.date, item.hasPdf ? 'PDF' : ''].filter(Boolean);
      const snippet = el('span', { className: 'r-snippet' });
      highlightInto(snippet, snippetFor(item, terms), terms);
      const link = el('a', { href: item.url, tabindex: '-1' }, [title, el('span', { className: 'r-meta', text: metaBits.join(' · ') }), snippet]);
      const li = el('li', { role: 'option', id: 'search-opt-' + n, 'aria-selected': 'false' }, [link]);
      li.addEventListener('mousemove', () => { if (active !== n) setActive(n); });
      list.append(li);
    });
    setActive(0);
  }

  function openSearch() {
    if (!dialog || !input) return;
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    input.select();
    input.focus();
    loadIndex().then(() => render(input.value));
  }
  function closeSearch() {
    if (!dialog || !dialog.open) return;
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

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
    dialog.addEventListener('click', event => { if (event.target === dialog) closeSearch(); });
    document.addEventListener('keydown', event => {
      const target = event.target;
      const typing = target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (dialog.open) closeSearch(); else openSearch();
      } else if (event.key === '/' && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        openSearch();
      }
    });
    const prefetch = () => { loadIndex(); };
    for (const btn of $$('[data-search-open]')) {
      btn.addEventListener('pointerenter', prefetch, { once: true });
      btn.addEventListener('focus', prefetch, { once: true });
    }
  }

  /* ---------- 笔记列表筛选 ---------- */
  const filterBar = $('[data-filter-bar]');
  if (filterBar) {
    const cards = $$('[data-note-card]');
    const status = $('[data-filter-status]');
    const empty = $('[data-filter-empty]');
    const catButtons = $$('[data-filter-cat]', filterBar);
    const tagButtons = $$('[data-filter-tag]', filterBar);
    const params = new URLSearchParams(location.search);
    const state = { category: params.get('category') || '', tag: params.get('tag') || '' };
    if (!state.category && !state.tag && location.hash.startsWith('#cat-')) state.category = decodeURIComponent(location.hash.slice(5));
    filterBar.hidden = false;

    const apply = () => {
      let shown = 0;
      for (const card of cards) {
        const tags = (card.dataset.tags || '').split('|');
        const ok = (!state.category || card.dataset.category === state.category) && (!state.tag || tags.includes(state.tag));
        card.hidden = !ok;
        if (ok) shown++;
      }
      for (const btn of catButtons) btn.setAttribute('aria-pressed', String(btn.dataset.filterCat === state.category));
      for (const btn of tagButtons) btn.setAttribute('aria-pressed', String(btn.dataset.filterTag === state.tag));
      if (empty) empty.hidden = shown !== 0;
      if (status) {
        const parts = [];
        const catBtn = catButtons.find(b => b.dataset.filterCat === state.category && state.category);
        if (catBtn) parts.push('分类「' + (catBtn.dataset.label || state.category) + '」');
        if (state.tag) parts.push('标签「#' + state.tag + '」');
        status.textContent = parts.length ? '筛选 ' + parts.join(' + ') + '：共 ' + shown + ' 篇' : '共 ' + shown + ' 篇笔记';
      }
      const next = new URLSearchParams();
      if (state.category) next.set('category', state.category);
      if (state.tag) next.set('tag', state.tag);
      const qs = next.toString();
      history.replaceState(null, '', location.pathname + (qs ? '?' + qs : ''));
    };
    for (const btn of catButtons) {
      btn.addEventListener('click', () => { state.category = btn.dataset.filterCat === state.category ? '' : btn.dataset.filterCat; apply(); });
    }
    for (const btn of tagButtons) {
      btn.addEventListener('click', () => { state.tag = btn.dataset.filterTag === state.tag ? '' : btn.dataset.filterTag; apply(); });
    }
    const reset = $('[data-filter-reset]');
    if (reset) reset.addEventListener('click', () => { state.category = ''; state.tag = ''; apply(); });
    apply();
  }

  /* ---------- 代码复制 ---------- */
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
  for (const btn of $$('.code-copy')) {
    btn.addEventListener('click', () => {
      const code = btn.closest('.code-block')?.querySelector('pre code');
      if (!code) return;
      copyText(code.textContent.replace(/\n$/, ''))
        .then(() => flash(btn, '已复制 ✓', true))
        .catch(() => flash(btn, '复制失败，请手动选择', false));
    });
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
      // 当前视口里没有标题时，高亮最近一个已经滚过的标题
      let last = null;
      for (const h of headings) if (h.getBoundingClientRect().top < 120) last = h;
      if (last) mark(last.id);
    }, { rootMargin: '-64px 0px -65% 0px', threshold: 0 });
    headings.forEach(h => observer.observe(h));
  }
  const mobileToc = $('.toc-mobile');
  if (mobileToc) {
    for (const link of $$('a', mobileToc)) link.addEventListener('click', () => { mobileToc.open = false; });
  }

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
