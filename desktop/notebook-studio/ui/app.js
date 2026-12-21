/* =====================================================================
 * Notebook J.app — 前端
 *
 * 结构：工具函数 → API → 命令小抄 → 菜单栏 → 视图（笔记 / 资料 / 网站 /
 * 工具箱 / 游戏 / 预览 / 发布）→ 对话框 → 快捷键 → 开机。
 * ===================================================================== */
(() => {
  'use strict';

  const PX = window.NJPixels;
  const Sound = window.NJSound;
  const TOKEN = document.querySelector('meta[name="studio-token"]')?.content || '';

  /* =====================================================================
   * 1. 小工具
   * ===================================================================== */
  const $ = (sel, root = document) => root.querySelector(sel);
  const PROPS = new Set(['checked', 'disabled', 'selected', 'hidden', 'draggable', 'title', 'placeholder', 'type', 'rows', 'min', 'max', 'step', 'readOnly', 'name', 'spellcheck', 'accept', 'multiple', 'src', 'href', 'alt']);

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    let pendingValue;
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v;
        else if (k === 'value') pendingValue = v;
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (PROPS.has(k)) el[k] = v;
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid instanceof Node ? kid : String(kid));
    }
    if (pendingValue !== undefined) el.value = pendingValue;
    return el;
  }

  function icon(name, scale = 2) {
    const t = document.createElement('template');
    t.innerHTML = PX.svg(name, scale);
    return t.content.firstChild;
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pad = n => String(n).padStart(2, '0');
  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function clock(ts = Date.now()) {
    const d = new Date(ts);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function debounce(fn, ms) {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  }
  const clone = v => JSON.parse(JSON.stringify(v ?? null));

  /** 给 shell 用的引号：简单的不加，带空格/中文的用双引号包起来 */
  function shq(s) {
    s = String(s ?? '');
    if (s === '') return '""';
    if (/^[A-Za-z0-9_\-.,/:=+%~]+$/.test(s)) return s;
    return '"' + s.replace(/(["\\$`])/g, '\\$1') + '"';
  }

  function countWords(t) {
    const cjk = (t.match(/[\u3400-\u9fff]/g) || []).length;
    const latin = (t.replace(/[\u3400-\u9fff]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
    return cjk + latin;
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error('读不了这个文件'));
      r.readAsDataURL(file);
    });
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = h('textarea', { value: text });
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast('已复制 · 去终端 ⌘V 试试');
  }

  /* =====================================================================
   * 2. 状态
   * ===================================================================== */
  const DEFAULT_CATS = [
    { id: 'school', name: '初高中学习', desc: '知识点、错题与学习方法' },
    { id: 'ai', name: 'AI 工具', desc: '常用 AI 工具、代理与环境配置' },
    { id: 'sources', name: '开源与信息渠道', desc: '好用的开源项目、课程与频道' },
    { id: 'college', name: '大学课程', desc: '课程推导、讲义与 PDF' },
    { id: 'life', name: '生活随笔', desc: '成长、心态与日常' },
  ];

  const VIEWS = [
    { id: 'notes', label: '笔记', icon: 'notebook', key: '1' },
    { id: 'files', label: '资料', icon: 'folder', key: '2' },
    { id: 'site', label: '网站', icon: 'house', key: '3' },
    { id: 'toolbox', label: '工具箱', icon: 'toolbox', key: '4' },
    { id: 'games', label: '游戏', icon: 'joystick', key: '5' },
    { id: 'preview', label: '预览', icon: 'eye', key: '6' },
    { id: 'publish', label: '发布', icon: 'rocket', key: '7' },
  ];

  const S = {
    state: null,
    notes: [],
    pdfs: [],
    images: [],
    site: {},
    toolbox: {},
    games: {},
    view: 'notes',
    mode: localStorage.getItem('nj.mode') || 'split',
    filter: { cat: 'all', q: '' },
    current: null, // { file, box, targetBox, meta, body }
    dirty: false,
    savedAt: 0,
    touchedUpdated: false,
    metaOpen: false,
    cfg: { site: null, toolbox: null, games: null },
    cfgBase: { site: '', toolbox: '', games: '' },
    jsonPeek: false,
    previewPath: '/',
    lastBuild: null,
    lastDeploy: null,
    vpsHost: localStorage.getItem('nj.vpsHost') || '',
    withServer: false,
    deployMode: 'auto',
    renderSeq: 0,
    ta: null,
  };

  const cats = () => (Array.isArray(S.site.categories) && S.site.categories.length ? S.site.categories : DEFAULT_CATS);
  const catName = id => cats().find(c => c.id === id)?.name || id || '未分类';
  const previewOrigin = () => (S.state?.previewOrigin || location.origin).replace(/\/$/, '');
  const cfgDirty = t => !!S.cfg[t] && JSON.stringify(S.cfg[t]) !== S.cfgBase[t];
  const anyDirty = () => S.dirty || ['site', 'toolbox', 'games'].some(cfgDirty);

  /* =====================================================================
   * 3. API
   * ===================================================================== */
  let busyCount = 0;
  function busy(delta) {
    busyCount = Math.max(0, busyCount + delta);
    document.body.classList.toggle('busy', busyCount > 0);
  }

  async function api(path, body, opts = {}) {
    const init = { method: body === undefined ? 'GET' : 'POST', headers: { 'X-Studio-Token': TOKEN } };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    if (!opts.quiet) busy(1);
    let res = null;
    let data;
    try {
      res = await fetch(path, init);
      try { data = await res.json(); } catch { data = { ok: false, error: `服务器返回了 HTTP ${res.status}` }; }
    } catch (e) {
      data = { ok: false, offline: true, error: `连不上本地服务（${e.message}）` };
    } finally {
      if (!opts.quiet) busy(-1);
    }
    data = data || {};
    if (data.command && !opts.noTape) tape(data.command, opts.label || path, data.ok !== false && !!res?.ok);
    if (!res || !res.ok || data.ok === false) {
      const err = new Error(data.error || data.message || `HTTP ${res ? res.status : '?'}`);
      err.data = data;
      throw err;
    }
    return data;
  }

  async function loadState() {
    const res = await api('/api/state', undefined, { quiet: true, noTape: true });
    S.state = res;
    S.notes = Array.isArray(res.notes) ? res.notes : [];
    S.pdfs = Array.isArray(res.pdfs) ? res.pdfs : [];
    S.images = Array.isArray(res.images) ? res.images : [];
    S.site = res.site || {};
    S.toolbox = res.toolbox || {};
    S.games = res.games || {};
    for (const t of ['site', 'toolbox', 'games']) {
      if (!cfgDirty(t)) { S.cfg[t] = null; S.cfgBase[t] = ''; }
    }
    if (!S.vpsHost && res.deploy?.vpsHost) S.vpsHost = res.deploy.vpsHost;
    return res;
  }

  async function reloadState() {
    try { await loadState(); } catch { /* 下一次再试 */ }
    if (S.view === 'notes') { refreshNoteRows(); renderStatus(); }
    else if (['files', 'publish', 'preview'].includes(S.view)) render();
    updateChrome();
  }

  function openExternal(target, url) {
    const label = { browser: '在浏览器打开', finder: '在 Finder 中显示', terminal: '打开终端' }[target];
    return api('/api/open-external', url ? { target, url } : { target }, { label }).catch(errorBox);
  }

  /* =====================================================================
   * 4. 命令小抄（Worksheet）—— 每个动作背后的真命令
   * ===================================================================== */
  const LESSONS = [
    { id: 'new-note', re: /^node\s+tools\/new-note\.mjs\b/, head: 'node tools/new-note.mjs', text: '用 Node 跑「新建笔记」脚本：按分类生成带小标题模板的 .md' },
    { id: 'build', re: /^node\s+tools\/build-site\.mjs\b/, head: 'node tools/build-site.mjs', text: '把 content/ 里的笔记和配置，重新生成成 site/ 里的网页' },
    { id: 'studio', re: /^node\s+tools\/studio-server\.mjs\b/, head: 'node tools/studio-server.mjs', text: '启动这个 App 背后的本地小服务器' },
    { id: 'node', re: /^node\b/, head: 'node', text: '用 Node.js 运行一个 JavaScript 脚本' },
    { id: 'publish', re: /^\.\/tools\/publish-site\.sh\b/, head: './tools/publish-site.sh', text: '发布脚本：① 构建 ② 隐私扫描 ③ 有服务器地址时再同步上线' },
    { id: 'ssh-copy-id', re: /^ssh-copy-id\b/, head: 'ssh-copy-id', text: '把本机公钥装到服务器上，以后 ssh 不用再输密码' },
    { id: 'ssh-keygen', re: /^ssh-keygen\b/, head: 'ssh-keygen', text: '生成一对 SSH 钥匙：公钥可以给服务器，私钥只留在本机' },
    { id: 'ssh', re: /^ssh\b/, head: 'ssh', text: '安全地登录远程服务器，并执行后面的命令' },
    { id: 'cat', re: /^cat\b/, head: 'cat', text: '把文件内容直接打印到终端里看' },
    { id: 'rm', re: /^rm\b/, head: 'rm', text: '删除文件 —— 终端里没有废纸篓，删了就没了' },
    { id: 'cp', re: /^cp\b/, head: 'cp', text: '复制文件：cp 从哪 到哪' },
    { id: 'mv', re: /^mv\b/, head: 'mv', text: '移动或改名：mv 旧位置 新位置' },
    { id: 'mkdir', re: /^mkdir\b/, head: 'mkdir', text: '新建文件夹' },
    { id: 'ls', re: /^ls\b/, head: 'ls', text: '列出文件夹里有什么' },
    { id: 'cd', re: /^cd\b/, head: 'cd', text: '走进某个文件夹' },
    { id: 'open', re: /^open\b/, head: 'open', text: 'macOS 专属：用默认 App 打开文件、网址或文件夹' },
    { id: 'tar', re: /^tar\b/, head: 'tar', text: '把一堆文件打成一个压缩包（c 打包 · z 压缩 · f 输出到）' },
    { id: 'git', re: /^git\b/, head: 'git', text: 'Git：给文件做版本存档，删错了也能找回来' },
    { id: 'curl', re: /^curl\b/, head: 'curl', text: '在终端里发网络请求' },
    { id: 'base64', re: /^base64\b/, head: 'base64', text: '把图片这类二进制转成纯文本（反过来也行）' },
    { id: 'echo', re: /^echo\b/, head: 'echo', text: '把一句话打印出来' },
  ];
  const FLAG_LESSONS = {
    '--slug': '自己指定网址里的英文名',
    '--pdf': '把 content/pdfs/ 里的 PDF 挂到这篇笔记下面',
    '--draft': '存成草稿：构建时跳过，不上网站',
    '--with-server': '连 server/ 代码一起同步过去',
    '-o': '临时设一个 ssh 选项',
    '-p': '缺的上级目录一起建，已存在也不报错',
    '-R': '连文件夹里面的东西一起处理',
    '-r': '连文件夹里面的东西一起处理',
    '-lh': '详细列表 + 大小用 KB/MB 显示',
    '-t': '指定类型',
    '-i': '指定用哪一把钥匙',
    '-a': '显示全部（包括隐藏文件）',
  };
  const ENV_LESSONS = {
    HOUSE_VPS_HOST: '环境变量：只对这一条命令生效，告诉脚本服务器是哪台',
    HOUSE_VPS_DIR: '环境变量：服务器上的部署目录',
    COPYFILE_DISABLE: '让 macOS 的 tar 别夹带 ._ 隐藏文件',
  };
  const OP_LESSONS = {
    '&&': '前一条成功了，才接着跑后一条',
    '||': '前一条失败了，才跑后一条',
    '|': '管道：把前一条的输出，直接喂给后一条',
    ';': '不管成败，按顺序一条条跑',
    '>': '把输出写进文件（覆盖）',
    '>>': '把输出追加到文件末尾',
  };

  const TOKEN_RE = /(\s+)|("(?:\\.|[^"\\])*"|'[^']*')|(&&|\|\||\||;|>>|>)|([A-Za-z_][A-Za-z0-9_]*=(?:"(?:\\.|[^"\\])*"|'[^']*'|\S*))|(\S+)/g;

  function tokenize(cmd) {
    const out = [];
    let expectProg = true;
    TOKEN_RE.lastIndex = 0;
    let m;
    while ((m = TOKEN_RE.exec(cmd))) {
      if (m[1]) out.push({ t: 'sp', s: m[1] });
      else if (m[2]) out.push({ t: 'str', s: m[2] });
      else if (m[3]) { out.push({ t: 'op', s: m[3] }); expectProg = true; }
      else if (m[4] && expectProg) out.push({ t: 'env', s: m[4] });
      else {
        const s = m[4] || m[5];
        if (expectProg) { out.push({ t: 'prog', s }); expectProg = false; }
        else if (/^--?[A-Za-z]/.test(s)) out.push({ t: 'flag', s });
        else out.push({ t: 'word', s });
      }
    }
    return out;
  }

  function cmdNode(cmd, cls = 'cmd') {
    const el = h('div', { class: cls });
    for (const tok of tokenize(cmd)) {
      if (tok.t === 'sp' || tok.t === 'word') el.append(tok.s);
      else el.append(h('span', { class: `tok-${tok.t}`, text: tok.s }));
    }
    return el;
  }

  function lessonsFor(cmd) {
    const toks = tokenize(cmd).filter(t => t.t !== 'sp');
    const out = [];
    const seen = new Set();
    const add = (code, text, id) => {
      if (!text || seen.has(code)) return;
      seen.add(code);
      out.push({ code, text, id });
    };
    let seg = [];
    const flush = () => {
      if (!seg.length) return;
      for (const t of seg.filter(t => t.t === 'env')) {
        const name = t.s.split('=')[0];
        add(name + '=', ENV_LESSONS[name] || '临时环境变量：只对这一条命令生效');
      }
      const rest = seg.filter(t => t.t !== 'env');
      const text = rest.map(t => t.s).join(' ');
      const lesson = LESSONS.find(l => l.re.test(text));
      if (lesson) add(lesson.head, lesson.text, lesson.id);
      for (const t of rest) {
        if (t.t === 'flag') {
          const name = t.s.split('=')[0];
          if (FLAG_LESSONS[name]) add(name, FLAG_LESSONS[name]);
        }
        if (t.t === 'str') add('"…"', '引号把带空格或中文的内容包成一个整体');
      }
      seg = [];
    };
    for (const t of toks) {
      if (t.t === 'op') { flush(); add(t.s, OP_LESSONS[t.s]); } else seg.push(t);
    }
    flush();
    return out;
  }

  const TAPE_KEY = 'nj.tape.v1';
  const LEARN_KEY = 'nj.learned.v1';
  let tapeItems = [];
  let learned = new Set();
  const newStampItems = new Set();
  const stampedOnce = new WeakSet(); // NEW badge already blinked: show it static on later re-renders
  let lastLearnedCount = -1;
  try { tapeItems = JSON.parse(localStorage.getItem(TAPE_KEY) || '[]'); } catch { tapeItems = []; }
  try { learned = new Set(JSON.parse(localStorage.getItem(LEARN_KEY) || '[]')); } catch { learned = new Set(); }

  function tape(command, label, ok = true) {
    const cmd = String(command);
    const bases = lessonsFor(cmd).filter(l => l.id).map(l => l.id);
    const known = bases.length > 0 && bases.every(id => learned.has(id));
    const item = { command: cmd, label, ok, at: Date.now(), known };
    tapeItems.unshift(item);
    tapeItems = tapeItems.slice(0, 60);
    const before = learned.size;
    for (const id of bases) learned.add(id);
    try {
      localStorage.setItem(TAPE_KEY, JSON.stringify(tapeItems));
      localStorage.setItem(LEARN_KEY, JSON.stringify([...learned]));
    } catch { /* 忽略 */ }
    if (learned.size > before) { newStampItems.add(item); stampedOnce.delete(item); Sound.play('success'); }
    renderTape();
    const win = $('#tapeWin');
    if (win.classList.contains('shut')) $('#tapeClose').classList.add('pressed');
  }

  function renderTape() {
    const list = $('#tapeList');
    const countEl = $('#learnedCount');
    countEl.textContent = `已学会 ${learned.size} 条`;
    if (lastLearnedCount >= 0 && learned.size > lastLearnedCount) {
      countEl.classList.remove('tick');
      void countEl.offsetWidth;
      countEl.classList.add('tick');
      setTimeout(() => countEl.classList.remove('tick'), 320);
    }
    lastLearnedCount = learned.size;
    if (!tapeItems.length) {
      list.replaceChildren(h('div', { class: 'tape-empty' },
        h('div', { text: '还没有命令。' }),
        h('div', { text: '保存、构建、发布时，这里会写下终端里的做法。' }),
      ));
      return;
    }
    const rows = tapeItems.map((it, i) => {
      const isNew = newStampItems.has(it);
      const mark = isNew ? h('span', { class: 'tape-new' + (stampedOnce.has(it) ? ' seen' : ''), text: 'NEW' })
        : it.known ? h('span', { class: 'tape-check', text: '✓', title: '已经学会' }) : null;
      return h('details', { class: 'tape-entry', open: i === 0 },
        h('summary', {}, cmdNode(it.command), mark),
        h('div', { class: 'tape-detail' },
          h('div', { class: 'what' }, (it.ok ? '' : '✗ ') + it.label, h('time', { text: clock(it.at) })),
          h('div', { class: 'acts' },
            h('button', { class: 'btn small', type: 'button', onclick: () => copyText(it.command) }, '复制'),
            h('button', { class: 'btn small', type: 'button', title: '复制命令，并打开终端', onclick: () => { copyText(it.command); openExternal('terminal'); } }, '终端'),
          ),
          h('div', { class: 'lessons' }, lessonsFor(it.command).map(l => h('div', { class: 'lesson' }, h('code', { text: l.code }), h('span', { text: l.text })))),
        ),
      );
    });
    list.replaceChildren(...rows);
    // after the first paint a NEW badge has blinked once; later re-renders show it still
    for (const it of newStampItems) stampedOnce.add(it);
  }

  let liveCommand = '';
  function setLive(cmd, label = '此刻等价于') {
    liveCommand = cmd;
    $('#liveLabel').textContent = label;
    $('#liveCmd').replaceChildren(...cmdNode(cmd, 'x').childNodes);
  }

  function updateLive() {
    let label = '此刻等价于';
    let cmd = '';
    const c = S.current;
    switch (S.view) {
      case 'notes':
        if (!c) cmd = 'ls content/notes/';
        else if (S.dirty) { label = '存储时会运行'; cmd = noteSaveCmd(c); }
        else cmd = `cat content/${c.box}/${c.file}`;
        break;
      case 'files': cmd = 'ls -lh content/pdfs/ content/images/'; break;
      case 'site': case 'toolbox': case 'games':
        if (cfgDirty(S.view)) { label = '存储时会运行'; cmd = 'node tools/build-site.mjs'; }
        else cmd = `cat content/${S.view}.json`;
        break;
      case 'preview': cmd = `open ${previewOrigin()}${S.previewPath}`; break;
      case 'publish': label = '点「发布」时会运行'; cmd = deployCmd(); break;
      default: cmd = 'node tools/studio-server.mjs';
    }
    setLive(cmd, label);
  }

  /* =====================================================================
   * 5. 提示 / 对话框
   * ===================================================================== */
  function toast(msg, ms = 2600) {
    const el = h('div', { class: 'toast', text: msg });
    $('#toasts').append(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, ms);
  }

  const dialogs = [];

  /**
   * dialog({ icon, title, body, buttons:[{label, value, default, cancel, left}], beforeClose(value) })
   * → Promise<value>
   */
  function dialog({ icon: iconName, title, body, buttons = [{ label: '好', value: 'ok', default: true }], beforeClose, onOpen, sound }) {
    return new Promise(resolve => {
      const overlay = $('#overlay');
      const content = typeof body === 'string' ? h('div', { class: 'd-text' }, h('p', { text: body })) : body;
      const main = h('div', { class: 'd-main' + (iconName ? '' : ' noicon') }, iconName ? icon(iconName, iconName === 'happy' || iconName === 'sad' ? 2 : 3) : null, content);
      const btnRow = h('div', { class: 'd-btns' });
      const inner = h('div', { class: 'dialog-inner' }, main, btnRow);
      const box = h('div', { class: 'dialog' + (title ? ' modal' : ''), role: 'dialog' },
        title ? h('div', { class: 'titlebar' }, h('span', { class: 'wtitle', text: title })) : null,
        inner);
      let done = false;
      const close = async value => {
        if (done) return;
        if (beforeClose) {
          const okToClose = await beforeClose(value, box);
          if (okToClose === false) return;
        }
        done = true;
        box.remove();
        dialogs.splice(dialogs.indexOf(entry), 1);
        if (!dialogs.length) overlay.classList.remove('show');
        updateLive();
        resolve(value);
      };
      const entry = { box, close, buttons };
      for (const b of buttons) {
        btnRow.append(h('button', {
          type: 'button',
          class: 'btn' + (b.default ? ' default' : '') + (b.left ? ' left' : ''),
          onclick: () => close(b.value),
        }, b.label));
      }
      dialogs.push(entry);
      overlay.append(box);
      overlay.classList.add('show');
      if (sound) Sound.play(sound);
      requestAnimationFrame(() => {
        const first = box.querySelector('input[type=text], input[type=url], input:not([type]), textarea');
        if (first) first.focus();
        if (onOpen) onOpen(box);
      });
    });
  }

  function errorBox(err) {
    const data = err?.data || {};
    const offline = data.offline;
    const body = h('div', { class: 'd-text' },
      h('b', { text: offline ? '笔记本和后台失联了' : '出了点状况' }),
      h('p', { text: err?.message || String(err) }),
      offline ? h('p', { text: '在终端里重新启动后台：' }) : null,
      offline ? cmdNode('node tools/studio-server.mjs', 'cmd-preview') : null,
      data.command ? h('div', { class: 'cmd-preview' }, h('span', { class: 'lbl', text: '对应的命令' }), cmdNode(data.command, 'x')) : null,
    );
    return dialog({ icon: offline ? 'sad' : 'bomb', body, buttons: [{ label: '知道了', value: 'ok', default: true }], sound: 'error' });
  }

  function confirmBox(text, detail, { icon: ic = 'page', ok = '好', cancel = '取消', sound = 'beep' } = {}) {
    const body = h('div', { class: 'd-text' }, h('b', { text }), detail ? (detail instanceof Node ? detail : h('p', { text: detail })) : null);
    return dialog({ icon: ic, body, sound, buttons: [{ label: cancel, value: false, cancel: true }, { label: ok, value: true, default: true }] }).then(v => v === true);
  }

  /* ---------- 弹出小菜单 ---------- */
  let openDrop = null;
  function closeDrop() {
    if (!openDrop) return;
    openDrop.el.remove();
    openDrop.anchor.classList.remove('open');
    openDrop = null;
  }
  function showDrop(anchor, items, { cls = '', menubar = false, align = 'left' } = {}) {
    closeDrop();
    const el = h('div', { class: 'dropdown ' + cls, role: 'menu' });
    if (items instanceof Node) el.append(items);
    else {
      for (const it of items) {
        if (it === '-') { el.append(h('div', { class: 'sep' })); continue; }
        const enabled = it.enabled ? it.enabled() : true;
        const checked = it.checked ? it.checked() : false;
        const btn = h('button', {
          type: 'button',
          class: 'mi' + (checked ? ' checked' : ''),
          disabled: !enabled,
          onclick: () => {
            btn.classList.add('flash');
            setTimeout(() => { closeDrop(); it.run(); }, 90);
          },
        }, h('span', { text: it.label }), it.kbd ? h('span', { class: 'kbd', text: it.kbd }) : null);
        el.append(btn);
      }
    }
    document.body.append(el);
    const r = anchor.getBoundingClientRect();
    el.style.top = `${menubar ? r.bottom : r.bottom + 2}px`;
    let left = align === 'right' ? r.right - el.offsetWidth : r.left;
    left = Math.max(4, Math.min(left, innerWidth - el.offsetWidth - 4));
    el.style.left = `${left}px`;
    anchor.classList.add('open');
    openDrop = { el, anchor, menubar };
    Sound.play('menu');
  }
  document.addEventListener('mousedown', e => {
    if (openDrop && !openDrop.el.contains(e.target) && !openDrop.anchor.contains(e.target)) closeDrop();
  }, true);

  /* =====================================================================
   * 6. 菜单栏
   * ===================================================================== */
  const inEditor = () => S.view === 'notes' && !!S.current && !!S.ta;

  function menus() {
    return [
      {
        id: 'logo', title: icon('logo', 1), items: [
          { label: '关于 Notebook J…', run: aboutBox },
          { label: '声音设置…', run: () => openSoundPanel() },
          '-',
          { label: '重新开机', run: async () => { if (!anyDirty() || await confirmBox('有没存储的修改，确定重新开机？', '重新开机会丢掉它们。', { ok: '重新开机' })) { S.dirty = false; S.cfg = { site: null, toolbox: null, games: null }; location.reload(); } } },
        ],
      },
      {
        id: 'file', title: '文件', items: [
          { label: '新笔记…', kbd: '⌘N', run: () => newNoteDialog() },
          { label: '存储', kbd: '⌘S', run: saveCurrent, enabled: () => S.dirty || ['site', 'toolbox', 'games'].some(t => S.view === t && cfgDirty(t)) },
          { label: '删除笔记…', run: () => S.current && deleteNoteFlow(S.current.file, S.current.box, S.current.meta.title), enabled: () => !!S.current },
          '-',
          { label: '上传照片…', run: () => pickImages() },
          { label: '上传 PDF…', run: () => $('#pickPdf').click() },
          '-',
          { label: '在 Finder 中显示仓库', run: () => openExternal('finder') },
          { label: '打开终端', run: () => openExternal('terminal') },
        ],
      },
      {
        id: 'edit', title: '编辑', items: [
          { label: '插入照片…', kbd: '⇧⌘I', run: imageDialog, enabled: inEditor },
          { label: '插入链接…', kbd: '⌘K', run: linkDialog, enabled: inEditor },
          { label: '行内公式 $…$', kbd: '⌘M', run: () => wrap('$', '$', 'x^2'), enabled: inEditor },
          { label: '公式块 $$…$$', kbd: '⇧⌘M', run: mathBlock, enabled: inEditor },
          { label: '代码块', kbd: '⇧⌘C', run: () => codeBlock('js'), enabled: inEditor },
          { label: '提示框', run: () => callout('tip'), enabled: inEditor },
          '-',
          { label: '粗体', kbd: '⌘B', run: () => wrap('**', '**', '重点'), enabled: inEditor },
          { label: '斜体', kbd: '⌘I', run: () => wrap('*', '*', '强调'), enabled: inEditor },
          { label: '行内代码', kbd: '⌘E', run: () => wrap('`', '`', 'code'), enabled: inEditor },
        ],
      },
      {
        id: 'view', title: '显示', items: [
          ...VIEWS.map(v => ({ label: v.label, kbd: '⌘' + v.key, run: () => go(v.id), checked: () => S.view === v.id })),
          '-',
          { label: '只写', run: () => setMode('write'), checked: () => S.mode === 'write' },
          { label: '分栏', run: () => setMode('split'), checked: () => S.mode === 'split' },
          { label: '只看', run: () => setMode('read'), checked: () => S.mode === 'read' },
          { label: '切换写 / 分栏 / 看', kbd: '⌘\\', run: cycleMode },
          '-',
          { label: '命令小抄', run: toggleTape, checked: () => !$('#tapeWin').classList.contains('shut') },
        ],
      },
      {
        id: 'special', title: '特别', items: [
          { label: '构建并检查隐私', kbd: '⇧⌘B', run: runBuild },
          { label: '发布到服务器…', run: () => go('publish') },
          '-',
          { label: '在浏览器打开网站', run: () => openExternal('browser', previewOrigin() + '/') },
          '-',
          { label: '清空命令小抄', run: () => { tapeItems = []; localStorage.removeItem(TAPE_KEY); renderTape(); } },
        ],
      },
    ];
  }

  function buildMenubar() {
    const bar = $('#menubar');
    bar.replaceChildren();
    for (const m of menus()) {
      const t = h('button', { type: 'button', class: 'm-title' + (m.id === 'logo' ? ' m-logo' : ''), 'data-menu': m.id, title: m.id === 'logo' ? 'Notebook J' : null }, m.title);
      const open = () => showDrop(t, menus().find(x => x.id === m.id).items, { menubar: true });
      t.addEventListener('mousedown', e => {
        e.preventDefault();
        if (openDrop && openDrop.anchor === t) closeDrop(); else open();
      });
      t.addEventListener('mouseenter', () => { if (openDrop?.menubar && openDrop.anchor !== t) open(); });
      bar.append(t);
    }
    bar.append(h('div', { class: 'spacer' }));
    const right = h('div', { class: 'm-right' },
      h('span', { class: 'm-dirty', id: 'mDirty' }),
      h('button', { type: 'button', id: 'mSound', title: '声音开 / 关（点一下）', onclick: () => { Sound.unlock(); const muted = Sound.toggleMute(); if (!muted) Sound.play('toggle'); paintSound(); } }),
      h('button', { type: 'button', id: 'mSoundMore', title: '音量与音效', text: '▾', onmousedown: e => { e.preventDefault(); if (openDrop?.anchor.id === 'mSoundMore') closeDrop(); else openSoundPanel(); } }),
      h('span', { class: 'm-clock', id: 'mClock', text: clock() }),
    );
    bar.append(right);
    paintSound();
  }

  function paintSound() {
    const btn = $('#mSound');
    if (!btn) return;
    btn.replaceChildren(icon(Sound.settings.muted ? 'mute' : 'speaker', 1));
    btn.title = Sound.settings.muted ? '声音已关 · 点一下打开' : '声音已开 · 点一下静音';
  }

  function openSoundPanel() {
    const s = Sound.settings;
    const vol = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: s.volume, oninput: e => { Sound.set({ volume: Number(e.target.value), muted: false }); paintSound(); } });
    vol.addEventListener('change', () => Sound.play('click'));
    const panel = h('div', {},
      h('h4', { text: '声音' }),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !s.muted, onchange: e => { Sound.set({ muted: !e.target.checked }); paintSound(); } }), '开启声音'),
      h('label', {}, h('span', { text: '音量' }), vol),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.typing, onchange: e => Sound.set({ typing: e.target.checked }) }), '打字机键声'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.ui, onchange: e => Sound.set({ ui: e.target.checked }) }), '按钮 / 软盘 / 废纸篓音效'),
      h('div', { class: 'row-btns' },
        h('button', { class: 'btn small', type: 'button', onclick: () => { Sound.unlock().then(() => Sound.chime()); } }, '听开机声'),
        h('button', { class: 'btn small', type: 'button', onclick: demoTyping }, '听打字'),
        h('button', { class: 'btn small', type: 'button', onclick: () => Sound.play('disk') }, '听软盘'),
      ),
    );
    showDrop($('#mSoundMore'), panel, { cls: 'sound-panel', menubar: true, align: 'right' });
  }

  async function demoTyping() {
    await Sound.unlock();
    for (const k of 'Notebook J'.split('').concat([' ', 'Backspace', 'Enter'])) { Sound.key(k); await sleep(85 + Math.random() * 60); }
  }

  function updateChrome() {
    const v = VIEWS.find(x => x.id === S.view);
    let t = `Notebook J — ${v ? v.label : ''}`;
    if (S.view === 'notes' && S.current) t = `${S.current.meta.title || '未命名'}${S.dirty ? ' •' : ''}`;
    $('#mainTitle').textContent = t;
    const md = $('#mDirty');
    if (md) md.textContent = anyDirty() ? '● 未存储' : '';
    document.querySelectorAll('.rail-item').forEach(b => b.classList.toggle('active', b.dataset.view === S.view));
    updateLive();
  }

  /* =====================================================================
   * 7. 主窗口 + 视图切换
   * ===================================================================== */
  function buildRail() {
    const rail = $('#rail');
    rail.replaceChildren(...VIEWS.map(v => h('button', {
      type: 'button', class: 'rail-item', 'data-view': v.id, title: `${v.label}（⌘${v.key}）`, onclick: () => go(v.id),
    }, icon(v.icon, 2), h('span', { text: v.label }), h('span', { class: 'k', text: '⌘' + v.key }))));
  }

  function go(view) {
    if (S.view === 'notes' && S.ta) S.cursor = [S.ta.selectionStart, S.ta.selectionEnd, S.ta.scrollTop];
    S.view = view;
    render();
  }

  function render() {
    const content = $('#content');
    S.ta = null;
    switch (S.view) {
      case 'notes': content.replaceChildren(renderNotes()); afterNotesMount(); break;
      case 'files': content.replaceChildren(renderFiles()); break;
      case 'site': case 'toolbox': case 'games': content.replaceChildren(renderConfig(S.view)); break;
      case 'preview': content.replaceChildren(renderPreview()); break;
      case 'publish': content.replaceChildren(renderPublish()); break;
      default: content.replaceChildren();
    }
    updateChrome();
  }

  /* =====================================================================
   * 8. 笔记视图
   * ===================================================================== */
  function renderNotes() {
    const view = h('div', { class: 'notes-view' });
    view.append(renderNoteList(), h('div', { class: 'note-pane', id: 'notePane' }));
    return view;
  }

  function afterNotesMount() {
    refreshNoteRows();
    renderNotePane();
  }

  function renderNoteList() {
    const search = h('input', {
      type: 'search', placeholder: '搜标题、标签…', value: S.filter.q,
      oninput: e => { S.filter.q = e.target.value; refreshNoteRows(); },
    });
    const chips = [{ id: 'all', name: '全部' }, ...cats(), { id: 'draft', name: '草稿' }, { id: 'private', name: '🔒私密' }];
    const catRow = h('div', { class: 'nl-cats' }, chips.map(c => h('button', {
      type: 'button', class: S.filter.cat === c.id ? 'on' : '', title: c.desc || '',
      onclick: e => {
        S.filter.cat = c.id;
        const btn = e.currentTarget;
        btn.parentNode.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === btn));
        refreshNoteRows();
      },
    }, catPattern(c.id), shortCat(c))));
    const rowsEl = h('div', { class: 'nl-rows', id: 'noteRows' });
    rowsEl.addEventListener('keydown', onNoteRowsKey);
    return h('div', { class: 'note-list' },
      h('div', { class: 'nl-head' },
        h('div', { class: 'row' }, search, h('button', { class: 'btn small', type: 'button', title: '新笔记（⌘N）', onclick: () => newNoteDialog() }, '＋ 新建')),
        catRow,
      ),
      rowsEl,
    );
  }

  function onNoteRowsKey(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return;
    const rows = [...e.currentTarget.querySelectorAll('.note-row')];
    if (!rows.length) return;
    const i = rows.indexOf(t.closest('.note-row'));
    if (i < 0) return;
    let j = null;
    if (e.key === 'ArrowDown') j = Math.min(rows.length - 1, i + 1);
    else if (e.key === 'ArrowUp') j = Math.max(0, i - 1);
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = rows.length - 1;
    else if (e.key === 'Enter') { e.preventDefault(); rows[i].click(); return; }
    else return;
    e.preventDefault();
    rows[j].focus();
  }

  function shortCat(c) {
    const map = { school: '初高中', ai: 'AI', sources: '信息源', college: '大学', life: '生活' };
    return map[c.id] || c.name;
  }

  const CAT_PATTERN = new Set(['school', 'ai', 'sources', 'college', 'life']);
  function catPattern(id) {
    return CAT_PATTERN.has(id) ? h('span', { class: `cat-pat cat-pat-${id}`, 'aria-hidden': 'true' }) : null;
  }

  function filteredNotes() {
    const q = S.filter.q.trim().toLowerCase();
    return S.notes.filter(n => {
      if (S.filter.cat === 'private') { if (n.box !== 'private') return false; }
      else if (S.filter.cat === 'draft') { if (!n.draft) return false; }
      else if (S.filter.cat !== 'all' && n.category !== S.filter.cat) return false;
      if (!q) return true;
      return [n.title, n.slug, n.summary, catName(n.category), ...(n.tags || [])].some(v => String(v || '').toLowerCase().includes(q));
    }).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(b.date).localeCompare(String(a.date)));
  }

  function refreshNoteRows() {
    const rows = $('#noteRows');
    if (!rows) return;
    const prevRows = [...rows.querySelectorAll('.note-row')];
    const focusIdx = prevRows.indexOf(document.activeElement);
    const list = filteredNotes();
    if (!list.length) {
      rows.replaceChildren(h('div', { class: 'tape-empty', text: S.notes.length ? '没有符合条件的笔记。' : '还没有笔记。按 ⌘N 写第一篇吧。' }));
      return;
    }
    const pinned = list.filter(n => n.pinned);
    const others = list.filter(n => !n.pinned);
    const out = [];
    if (pinned.length) out.push(h('div', { class: 'nl-group', text: '置顶' }), ...pinned.map(noteRow));
    if (others.length) out.push(h('div', { class: 'nl-group', text: pinned.length ? '其余' : `共 ${others.length} 篇` }), ...others.map(noteRow));
    rows.replaceChildren(...out);
    if (focusIdx >= 0) {
      const next = rows.querySelectorAll('.note-row')[focusIdx];
      if (next) next.focus();
    }
  }

  function noteRow(n) {
    const active = S.current && S.current.file === n.file && S.current.box === n.box;
    const row = h('button', {
      type: 'button',
      class: 'note-row' + (active ? ' active' : ''),
      draggable: true,
      title: n.summary || n.title,
      onclick: () => openNote(n.file, n.box),
    },
      icon(n.box === 'private' ? 'lock' : 'page', 1),
      h('span', { class: 't', text: n.title || n.file }),
      h('span', { class: 'm' },
        h('span', { text: n.date || '' }),
        catPattern(n.category),
        h('span', { text: '· ' + shortCat({ id: n.category, name: catName(n.category) }) }),
        n.pinned ? h('span', { class: 'chip', text: '置顶' }) : null,
        n.draft ? h('span', { class: 'chip dither', text: '草稿' }) : null,
        n.pdf ? h('span', { class: 'chip', text: 'PDF' }) : null,
      ),
    );
    row.addEventListener('dragstart', e => {
      e.dataTransfer.setData('application/x-nj-note', JSON.stringify({ file: n.file, box: n.box, title: n.title }));
      e.dataTransfer.effectAllowed = 'move';
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
    return row;
  }

  async function confirmDiscard() {
    if (!S.dirty || !S.current) return true;
    const v = await dialog({
      icon: 'notebook',
      sound: 'beep',
      body: h('div', { class: 'd-text' }, h('b', { text: `存储对《${S.current.meta.title || '未命名'}》的修改吗？` }), h('p', { text: '不存储的话，刚才写的会丢掉。' })),
      buttons: [
        { label: '不存储', value: 'discard', left: true },
        { label: '取消', value: 'cancel', cancel: true },
        { label: '存储', value: 'save', default: true },
      ],
    });
    if (v === 'cancel') return false;
    if (v === 'save') return saveNote();
    S.dirty = false;
    return true;
  }

  async function openNote(file, box, { force = false } = {}) {
    if (!force && S.current && S.current.file === file && S.current.box === box) {
      if (S.view !== 'notes') go('notes');
      return;
    }
    if (!force && !(await confirmDiscard())) return;
    try {
      const res = await api(`/api/note?box=${encodeURIComponent(box)}&file=${encodeURIComponent(file)}`, undefined, { label: '打开笔记' });
      loadCurrent(res.note || {}, file, box);
    } catch (e) { errorBox(e); }
  }

  function loadCurrent(note, file, box) {
    const { body = '', ...meta } = note;
    S.current = {
      file: note.file || file,
      box: note.box || box || 'notes',
      targetBox: note.box || box || 'notes',
      body: String(body),
      meta: {
        title: meta.title || '',
        slug: meta.slug || '',
        date: meta.date || today(),
        updated: meta.updated || meta.date || today(),
        category: meta.category || 'life',
        tags: Array.isArray(meta.tags) ? meta.tags : (meta.tags ? String(meta.tags).split(/[,，]/).map(s => s.trim()).filter(Boolean) : []),
        summary: meta.summary || '',
        pinned: !!meta.pinned,
        draft: !!meta.draft,
        pdf: meta.pdf || '',
      },
    };
    S.dirty = false;
    S.touchedUpdated = false;
    S.savedAt = 0; // just opened: nothing saved this session, so don't fake a save time
    S.cursor = null;
    if (S.view !== 'notes') { S.view = 'notes'; render(); }
    else { refreshNoteRows(); renderNotePane(); updateChrome(); }
  }

  function markDirty() {
    if (!S.dirty) { S.dirty = true; updateChrome(); }
    else updateLive();
    renderStatus();
  }

  function noteSaveCmd(c) {
    const parts = [];
    if (c.targetBox !== c.box) parts.push(`mv content/${c.box}/${c.file} content/${c.targetBox}/`);
    parts.push('node tools/build-site.mjs');
    return parts.join(' && ');
  }

  /* ---------- 编辑面板 ---------- */
  function renderNotePane() {
    const pane = $('#notePane');
    if (!pane) return;
    const c = S.current;
    if (!c) {
      pane.replaceChildren(h('div', { class: 'empty' },
        icon('notebook', 4),
        h('h3', { text: '选一篇笔记，或者写一篇新的' }),
        h('p', { text: '⌘N 新建 · 照片可以直接拖进来或 ⌘V 粘贴' }),
        h('button', { class: 'btn default', type: 'button', onclick: () => newNoteDialog() }, '新笔记…'),
      ));
      return;
    }

    const meta = h('div', { class: 'note-meta', id: 'noteMeta' });
    const ta = h('textarea', {
      class: 'body-ta',
      spellcheck: false,
      value: c.body,
      placeholder: '开始写吧……\n\n## 小标题\n公式 $E=mc^2$ · 照片直接拖进来 · ⌘K 加链接',
    });
    S.ta = ta;
    ta.addEventListener('input', () => { c.body = ta.value; markDirty(); schedulePreview(); });
    ta.addEventListener('keydown', onEditorKey);
    ta.addEventListener('paste', onEditorPaste);
    const taWrap = h('div', { class: 'ta-wrap' }, ta);
    wireEditorDrop(taWrap);

    const preview = h('div', { class: 'preview-wrap', id: 'previewWrap' },
      h('div', { class: 'preview-flag' }, h('span', { text: '实时预览（KaTeX + 代码高亮，和网站同一个渲染器）' }), h('span', { id: 'previewState', text: '' })),
      h('div', { class: 'doc', id: 'previewDoc' }),
    );
    // 预览里的链接：站内路径去「预览」页看，外链交给浏览器，绝不让 App 窗口跳走
    preview.addEventListener('click', e => {
      const a = e.target.closest('a[href]');
      if (!a) return;
      e.preventDefault();
      const href = a.getAttribute('href');
      if (href.startsWith('#')) return;
      if (href.startsWith('/')) { S.previewPath = href; go('preview'); return; }
      if (/^(https?:|mailto:)/i.test(href)) openExternal('browser', href);
    });

    pane.replaceChildren(
      meta,
      renderToolbar(),
      h('div', { class: `editor-area mode-${S.mode}`, id: 'editorArea' }, taWrap, preview),
      h('div', { class: 'statusbar', id: 'statusbar' }),
    );
    renderMeta();
    renderStatus();
    if (S.mode !== 'write') renderPreviewNow();
    if (S.cursor) {
      const [a, b, top] = S.cursor;
      requestAnimationFrame(() => { ta.setSelectionRange(a, b); ta.scrollTop = top; });
      S.cursor = null;
    }
  }

  function renderMeta() {
    const box = $('#noteMeta');
    const c = S.current;
    if (!box || !c) return;
    const m = c.meta;
    const title = h('input', {
      type: 'text', class: 'title-input', value: m.title, placeholder: '标题',
      oninput: e => { m.title = e.target.value; markDirty(); updateChrome(); schedulePreview(); },
    });
    const catSeg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '分类' }, cats().map(cat => h('button', {
      type: 'button', class: m.category === cat.id ? 'on' : '', title: cat.desc || '',
      onclick: () => { m.category = cat.id; markDirty(); renderMeta(); },
    }, cat.name)));

    const status = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '状态' },
      h('button', { type: 'button', class: m.draft ? '' : 'on', title: '构建时会出现在网站上', onclick: () => { m.draft = false; markDirty(); renderMeta(); Sound.play('toggle'); } }, '公开'),
      h('button', { type: 'button', class: m.draft ? 'on' : '', title: 'draft: true · 构建时跳过', onclick: () => { m.draft = true; markDirty(); renderMeta(); Sound.play('toggle'); } }, '草稿'),
    );
    const pin = h('label', { class: 'check', title: '置顶在首页最上面' }, h('input', { type: 'checkbox', checked: m.pinned, onchange: e => { m.pinned = e.target.checked; markDirty(); } }), '置顶');
    const priv = h('label', { class: 'check', title: 'content/private/ · 不进 git，也不会发布' }, h('input', {
      type: 'checkbox', checked: c.targetBox === 'private',
      onchange: e => { c.targetBox = e.target.checked ? 'private' : 'notes'; markDirty(); },
    }), icon('lock', 1), '私密箱');

    const more = h('button', { type: 'button', class: 'disclose' + (S.metaOpen ? ' open' : ''), onclick: () => { S.metaOpen = !S.metaOpen; renderMeta(); } }, '更多信息');

    const fields = h('div', { class: 'meta-more', hidden: !S.metaOpen },
      field('网址名 slug', h('input', { type: 'text', value: m.slug, placeholder: 'english-words-only', oninput: e => { m.slug = e.target.value.trim(); markDirty(); } }), '只能用小写字母、数字和 -'),
      field('写于', h('input', { type: 'date', value: m.date, onchange: e => { m.date = e.target.value; markDirty(); } })),
      field('更新于', h('input', { type: 'date', value: m.updated, onchange: e => { m.updated = e.target.value; S.touchedUpdated = true; markDirty(); } }), '存储时自动改成今天'),
      field('标签', h('input', { type: 'text', value: m.tags.join(', '), placeholder: '用逗号分开', oninput: e => { m.tags = e.target.value.split(/[,，]/).map(s => s.trim()).filter(Boolean); markDirty(); } })),
      field('附带 PDF', pdfSelect(m.pdf, v => { m.pdf = v; markDirty(); schedulePreview(); })),
      field('一句话摘要', h('input', { type: 'text', value: m.summary, placeholder: '列表和搜索里显示的那句话', oninput: e => { m.summary = e.target.value; markDirty(); } }), null, 'wide'),
    );

    box.replaceChildren(
      title,
      h('div', { class: 'meta-row' }, catSeg),
      h('div', { class: 'meta-row' }, status, pin, priv, h('span', { class: 'sepbar' }), more,
        h('span', { class: 'inactive-note', text: `content/${c.box}/${c.file}` })),
      fields,
    );
  }

  function field(label, input, hint, cls) {
    return h('label', { class: 'field' + (cls ? ' ' + cls : '') }, h('span', {}, label, hint ? h('small', { text: ' ' + hint }) : null), input);
  }

  function pdfSelect(value, onChange) {
    const names = S.pdfs.map(p => p.name);
    if (value && !names.includes(value)) names.unshift(value);
    const sel = h('select', { onchange: e => onChange(e.target.value) },
      h('option', { value: '', text: '（不附 PDF）' }),
      names.map(n => h('option', { value: n, text: n })));
    sel.value = value || '';
    return sel;
  }

  function renderToolbar() {
    const tb = (label, title, run, ic) => h('button', { type: 'button', class: 'tb', title, onclick: e => run(e.currentTarget) }, ic ? icon(ic, 1) : null, label);
    const modes = h('div', { class: 'seg', id: 'modeSeg' }, [['write', '写'], ['split', '分栏'], ['read', '看']].map(([id, label]) => h('button', {
      type: 'button', class: S.mode === id ? 'on' : '', 'data-mode': id, title: '⌘\\ 切换', onclick: () => setMode(id),
    }, label)));
    return h('div', { class: 'toolbar' },
      tb('照片', '插入照片（⇧⌘I）· 也可以拖进来或 ⌘V 粘贴', imageDialog, 'photo'),
      tb('链接', '插入链接（⌘K）', linkDialog),
      tb(h('span', { class: 'mono', text: '$x$' }), '行内公式（⌘M）', () => wrap('$', '$', 'x^2')),
      tb(h('span', { class: 'mono', text: '$$' }), '公式块（⇧⌘M）', mathBlock),
      tb('代码 ▾', '代码块', a => showDrop(a, CODE_LANGS.map(([id, label]) => ({ label, run: () => codeBlock(id) })))),
      tb('提示框 ▾', '> [!TIP] 这种彩色提示框', a => showDrop(a, CALLOUTS.map(([id, label]) => ({ label: `${label}  [!${id.toUpperCase()}]`, run: () => callout(id) })))),
      tb('PDF ▾', '给这篇笔记挂一个 PDF', pdfMenu, 'page'),
      h('span', { class: 'vsep' }),
      tb(h('b', { text: 'B' }), '粗体（⌘B）', () => wrap('**', '**', '重点')),
      tb(h('i', { text: 'I' }), '斜体（⌘I）', () => wrap('*', '*', '强调')),
      tb('H', '小标题', () => linePrefix('## ')),
      tb('• 列表', '列表', () => linePrefix('- ')),
      tb('☐ 待办', '待办清单', () => linePrefix('- [ ] ')),
      h('span', { class: 'grow' }),
      modes,
      h('button', { class: 'btn small', type: 'button', title: '在网站预览里打开这篇', onclick: () => { S.previewPath = `/notes/${S.current.meta.slug}`; go('preview'); } }, '网站里看'),
      h('button', { class: 'btn small default', type: 'button', title: '存储（⌘S）', onclick: saveCurrent }, '存储'),
    );
  }

  const CODE_LANGS = [['js', 'JavaScript'], ['py', 'Python'], ['sh', 'Shell / 终端'], ['c', 'C'], ['cpp', 'C++'], ['tex', 'LaTeX'], ['json', 'JSON'], ['ts', 'TypeScript'], ['text', '纯文本']];
  const CALLOUTS = [['note', '说明'], ['tip', '小提示'], ['important', '重要'], ['warning', '注意']];

  function pdfMenu(anchor) {
    const items = S.pdfs.map(p => ({
      label: `${p.name}  ·  ${p.size}`,
      checked: () => S.current?.meta.pdf === p.name,
      run: () => { S.current.meta.pdf = p.name; markDirty(); renderMeta(); schedulePreview(); toast(`已挂上 ${p.name}，网页里会嵌入阅读器`); },
    }));
    showDrop(anchor, [
      ...items,
      ...(items.length ? ['-'] : []),
      { label: '上传新的 PDF…', run: () => $('#pickPdf').click() },
      { label: '取下 PDF', enabled: () => !!S.current?.meta.pdf, run: () => { S.current.meta.pdf = ''; markDirty(); renderMeta(); schedulePreview(); } },
    ]);
  }

  function setMode(mode) {
    S.mode = mode;
    localStorage.setItem('nj.mode', mode);
    const area = $('#editorArea');
    if (area) {
      area.className = `editor-area mode-${mode}`;
      document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
      if (mode !== 'write') renderPreviewNow();
    }
    Sound.play('toggle');
  }
  function cycleMode() {
    const order = ['write', 'split', 'read'];
    setMode(order[(order.indexOf(S.mode) + 1) % 3]);
  }

  function renderStatus() {
    const bar = $('#statusbar');
    const c = S.current;
    if (!bar || !c) return;
    const body = c.body;
    const imgs = (body.match(/!\[[^\]]*\]\([^)]*\)/g) || []).length;
    const links = (body.match(/(?<!!)\[[^\]]+\]\([^)]*\)/g) || []).length;
    const maths = (body.match(/\$\$[\s\S]+?\$\$|\$[^$\n]+\$/g) || []).length;
    bar.replaceChildren(
      h('span', { class: 'save-receipt' + (S.dirty ? ' dirty' : '') },
        icon('disk', 1),
        h('span', { text: S.dirty ? '未存储 •' : (S.savedAt ? `已存储 ${clock(S.savedAt)}` : '已存储') })),
      h('span', { text: `${countWords(body)} 字` }),
      h('span', { text: `${body.split('\n').length} 行` }),
      h('span', { text: `照片 ${imgs} · 链接 ${links} · 公式 ${maths}` }),
      h('span', { class: 'grow' }),
      h('span', { text: c.targetBox !== c.box ? `将移到 content/${c.targetBox}/` : (c.box === 'private' ? '🔒 私密箱 · 不发布' : (c.meta.draft ? '草稿 · 不发布' : '公开')) }),
    );
  }

  function flashSaveDisk() {
    const svg = $('#statusbar .save-receipt .px');
    if (!svg) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    svg.classList.add('invert');
    setTimeout(() => svg.classList.remove('invert'), 70);
    setTimeout(() => svg.classList.add('invert'), 140);
    setTimeout(() => svg.classList.remove('invert'), 210);
  }

  /* ---------- 实时预览 ---------- */
  let previewSeq = 0;
  const schedulePreview = debounce(() => { if (S.mode !== 'write') renderPreviewNow(); }, 320);

  async function renderPreviewNow() {
    const doc = $('#previewDoc');
    const c = S.current;
    if (!doc || !c) return;
    const seq = ++previewSeq;
    const st = $('#previewState');
    if (st) st.textContent = '排版中…';
    try {
      const res = await api('/api/note/render', { body: c.body }, { quiet: true, noTape: true });
      if (seq !== previewSeq) return;
      const m = c.meta;
      const head = h('div', {},
        h('h1', { class: 'doc-title', text: m.title || '未命名' }),
        h('div', { class: 'doc-sub', text: [m.date, catName(m.category), ...(m.tags || []).map(t => '#' + t)].filter(Boolean).join(' · ') }),
      );
      const bodyEl = h('div', { html: res.html || '' });
      const pdf = m.pdf ? h('div', { class: 'pdf-note' }, icon('page', 1), `网页上这里会嵌入 PDF 阅读器：${m.pdf}`) : null;
      doc.replaceChildren(head, bodyEl, pdf || '');
      if (st) st.textContent = res.hasMath ? '含公式 ✓' : '';
    } catch (e) {
      if (seq !== previewSeq) return;
      doc.replaceChildren(h('div', { class: 'empty' }, icon('sad', 2), h('p', { text: '预览暂时出不来：' + e.message })));
      if (st) st.textContent = '';
    }
  }

  /* ---------- 编辑器动作 ---------- */
  function syncBody() {
    if (!S.ta || !S.current) return;
    if (S.current.body !== S.ta.value) {
      S.current.body = S.ta.value;
      markDirty();
      schedulePreview();
    }
  }

  function insertText(text, selFrom, selTo) {
    const ta = S.ta;
    if (!ta) return;
    ta.focus();
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    let ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch { ok = false; }
    if (!ok || ta.value.slice(start, start + text.length) !== text) {
      ta.setRangeText(text, start, end, 'end');
      if (selFrom != null) ta.setSelectionRange(start + selFrom, start + (selTo ?? selFrom));
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (selFrom != null) {
      ta.setSelectionRange(start + selFrom, start + (selTo ?? selFrom));
    }
    syncBody();
  }

  function selected() {
    const ta = S.ta;
    return ta ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : '';
  }

  function wrap(before, after, placeholder) {
    if (!S.ta) return;
    const sel = selected() || placeholder;
    insertText(before + sel + after, before.length, before.length + sel.length);
  }

  function blockPrefix() {
    const ta = S.ta;
    const s = ta.selectionStart;
    if (s === 0) return '';
    if (ta.value[s - 1] !== '\n') return '\n\n';
    if (s > 1 && ta.value[s - 2] !== '\n') return '\n';
    return '';
  }

  function insertBlock(open, inner, close) {
    if (!S.ta) return;
    const pre = blockPrefix();
    const text = pre + open + inner + close + '\n';
    insertText(text, pre.length + open.length, pre.length + open.length + inner.length);
  }

  function mathBlock() { insertBlock('$$\n', selected() || '\\int_0^1 x^2\\,dx = \\frac{1}{3}', '\n$$\n'); }
  function codeBlock(lang) { insertBlock('```' + lang + '\n', selected() || '', '\n```\n'); }
  function callout(type) {
    const sel = selected() || '写点要提醒的话';
    insertBlock(`> [!${type.toUpperCase()}]\n> `, sel.replace(/\n/g, '\n> '), '\n');
  }

  function linePrefix(prefix) {
    const ta = S.ta;
    if (!ta) return;
    const v = ta.value;
    const lineStart = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
    ta.focus();
    ta.setSelectionRange(lineStart, lineStart);
    insertText(prefix);
  }

  const LIST_RE = /^(\s*)([-*+]|\d+[.)]|>)(\s\[[ xX]\])?\s+/;

  function nextMarker(marker, checkbox) {
    let m = marker;
    const num = /^(\d+)([.)])$/.exec(marker);
    if (num) m = `${Number(num[1]) + 1}${num[2]}`;
    return m + (checkbox ? ' [ ]' : '');
  }

  function continueList(e) {
    const ta = S.ta;
    const v = ta.value;
    const pos = ta.selectionStart;
    if (pos !== ta.selectionEnd) return false;
    const lineStart = v.lastIndexOf('\n', pos - 1) + 1;
    let lineEnd = v.indexOf('\n', pos);
    if (lineEnd < 0) lineEnd = v.length;
    const line = v.slice(lineStart, lineEnd);
    const m = LIST_RE.exec(line);
    if (!m) return false;
    const prefix = m[0];
    // caret sits inside the marker itself (e.g. column 0 of "- item"): plain newline, no new marker
    if (pos - lineStart < prefix.length) return false;
    e.preventDefault();
    if (!line.slice(prefix.length).trim()) {
      ta.setSelectionRange(lineStart, pos);
      const before = ta.value.length;
      insertText('');
      if (ta.value.length === before) {
        ta.setRangeText('', lineStart, pos, 'end');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return true;
    }
    const cont = '\n' + m[1] + nextMarker(m[2], m[3]) + ' ';
    insertText(cont);
    return true;
  }

  function indentSelection(outdent) {
    const ta = S.ta;
    const v = ta.value;
    const selStart = ta.selectionStart;
    const selEnd = ta.selectionEnd;
    const blockStart = v.lastIndexOf('\n', selStart - 1) + 1;
    let blockEnd = v.indexOf('\n', selEnd);
    if (blockEnd < 0) blockEnd = v.length;
    if (selEnd > selStart && v[selEnd - 1] === '\n') blockEnd = selEnd - 1;
    const lines = v.slice(blockStart, blockEnd).split('\n');
    let beforeStart = 0;
    let beforeEnd = 0;
    const out = lines.map((ln, i) => {
      const lineStart = blockStart + lines.slice(0, i).reduce((a, l) => a + l.length + 1, 0);
      let delta = 0;
      let nl = ln;
      if (outdent) {
        const rm = /^ {1,2}/.exec(ln);
        if (rm) { delta = -rm[0].length; nl = ln.slice(rm[0].length); }
      } else {
        delta = 2;
        nl = '  ' + ln;
      }
      if (lineStart < selStart) beforeStart += delta;
      if (lineStart < selEnd) beforeEnd += delta;
      return nl;
    });
    ta.setSelectionRange(blockStart, blockEnd);
    const newLen = out.join('\n').length;
    const clampSel = v => Math.max(0, Math.min(newLen, v));
    insertText(out.join('\n'), clampSel(selStart - blockStart + beforeStart), clampSel(selEnd - blockStart + beforeEnd));
  }

  function onEditorKey(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      if (continueList(e)) return;
    }
    if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      const ta = S.ta;
      const multi = ta && ta.value.slice(ta.selectionStart, ta.selectionEnd).includes('\n');
      if (e.shiftKey) indentSelection(true);
      else if (multi) indentSelection(false);
      else insertText('  ');
    }
  }

  function onEditorPaste(e) {
    const items = [...(e.clipboardData?.items || [])];
    const files = items.filter(i => i.kind === 'file' && i.type.startsWith('image/')).map(i => i.getAsFile()).filter(Boolean);
    if (files.length) {
      e.preventDefault();
      insertImages(files, '截图');
      return;
    }
    // 粘贴网址时，如果选中了文字，自动变成 [文字](网址)
    const text = e.clipboardData?.getData('text/plain') || '';
    const sel = selected();
    if (sel && /^https?:\/\/\S+$/.test(text.trim()) && !/\n/.test(sel)) {
      e.preventDefault();
      insertText(`[${sel}](${text.trim()})`);
      toast('选中的文字已变成链接');
    }
  }

  function wireEditorDrop(wrapEl) {
    let depth = 0;
    wrapEl.addEventListener('dragenter', e => {
      if (![...e.dataTransfer.types].includes('Files')) return;
      depth++;
      wrapEl.classList.add('drop');
    });
    wrapEl.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) wrapEl.classList.remove('drop'); });
    wrapEl.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
    wrapEl.addEventListener('drop', e => {
      depth = 0;
      wrapEl.classList.remove('drop');
      const files = [...(e.dataTransfer?.files || [])];
      if (!files.length) return;
      e.preventDefault();
      const imgs = files.filter(f => f.type.startsWith('image/'));
      const pdfs = files.filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      if (imgs.length) insertImages(imgs, '');
      if (pdfs.length) uploadPdfFlow(pdfs[0], { attach: true });
    });
  }

  async function uploadImage(file, alt) {
    if (file.size > 20 * 1024 * 1024) throw new Error(`${file.name} 超过 20 MB，先压缩一下吧`);
    const dataBase64 = await fileToBase64(file);
    const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '');
    const name = file.name && file.name !== 'image.png' ? file.name : `paste-${today()}-${Date.now().toString(36).slice(-4)}.${ext}`;
    return api('/api/upload/image', { name, alt: alt || undefined, dataBase64 }, { label: `上传照片 ${name}` });
  }

  async function insertImages(files, alt) {
    for (const f of files) {
      const ph = `![上传中 ${f.name || '截图'}…]()`;
      if (S.ta) insertText(ph + '\n');
      try {
        const res = await uploadImage(f, alt);
        Sound.play('shutter');
        if (S.ta) replaceInBody(ph, res.markdown);
        toast(`照片已放进 content/images/`);
      } catch (e) {
        if (S.ta) replaceInBody(ph + '\n', '');
        errorBox(e);
      }
    }
    reloadState();
  }

  function replaceInBody(oldText, newText) {
    const ta = S.ta;
    if (!ta) return;
    const i = ta.value.indexOf(oldText);
    if (i < 0) return;
    ta.setRangeText(newText, i, i + oldText.length, 'preserve');
    syncBody();
  }

  function pickImages() {
    const input = $('#pickImage');
    input.value = '';
    input.onchange = () => {
      const files = [...input.files];
      if (!files.length) return;
      if (inEditor()) insertImages(files, '');
      else uploadLooseImages(files);
    };
    input.click();
  }

  async function uploadLooseImages(files) {
    for (const f of files) {
      try {
        const res = await uploadImage(f, '');
        Sound.play('shutter');
        toast(`已上传 ${res.name}`);
      } catch (e) { errorBox(e); }
    }
    reloadState();
  }

  /* ---------- 照片对话框 ---------- */
  function imageDialog() {
    if (!inEditor()) { toast('先打开一篇笔记'); return; }
    const alt = h('input', { type: 'text', placeholder: '比如：实验装置照片（可不填）', value: selected() });
    const choose = h('button', { class: 'btn', type: 'button' }, icon('photo', 1), '从电脑选照片…');
    const lib = h('div', { class: 'lib-grid' }, S.images.slice().reverse().map(img => h('button', {
      type: 'button', title: img.name,
      onclick: () => {
        const md = alt.value.trim() ? `![${alt.value.trim()}](${img.url})` : img.markdown;
        closer('cancel');
        insertText(md);
        Sound.play('shutter');
      },
    }, h('img', { src: img.url, alt: img.name, loading: 'lazy' }))));
    let closer = () => {};
    const body = h('div', { class: 'form-grid' },
      h('div', { class: 'd-text' }, h('b', { text: '插入照片' }), h('p', { text: '小窍门：截图后直接在编辑器里 ⌘V，或者把照片拖进来。' })),
      field('说明文字（alt）', alt, '读屏和加载失败时显示'),
      h('div', {}, choose),
      S.images.length ? field(`或者从已上传的照片里选（${S.images.length}）`, lib) : null,
      h('div', { class: 'cmd-preview' }, h('span', { class: 'lbl', text: '上传时等价于' }), h('code', { text: 'cp 照片.png content/images/ && node tools/build-site.mjs' })),
    );
    const p = dialog({ title: '照片', body, buttons: [{ label: '取消', value: 'cancel', default: true, cancel: true }] });
    closer = () => { const btn = $('#overlay .dialog:last-child .d-btns .btn'); if (btn) btn.click(); };
    choose.addEventListener('click', () => {
      const input = $('#pickImage');
      input.value = '';
      input.onchange = () => {
        const files = [...input.files];
        closer();
        if (files.length) insertImages(files, alt.value.trim());
      };
      input.click();
    });
    return p;
  }

  /* ---------- 链接对话框 ---------- */
  function linkDialog() {
    if (!inEditor()) { toast('先打开一篇笔记'); return; }
    const sel = selected();
    const isUrl = /^https?:\/\//.test(sel.trim());
    const text = h('input', { type: 'text', value: isUrl ? '' : sel, placeholder: '显示的文字' });
    const url = h('input', { type: 'url', value: isUrl ? sel.trim() : '', placeholder: 'https://…' });
    const preview = h('code', {});
    const noteSel = h('select', {
      onchange: e => {
        const n = S.notes.find(x => x.slug === e.target.value);
        if (n) { url.value = `/notes/${n.slug}`; if (!text.value) text.value = n.title; upd(); }
      },
    }, h('option', { value: '', text: '（选一篇）' }), S.notes.filter(n => n.box !== 'private' && !n.draft).map(n => h('option', { value: n.slug, text: n.title })));
    const normUrl = u => {
      u = u.trim();
      if (!u) return '';
      if (/^(https?:\/\/|mailto:|\/|#|\.{1,2}\/)/i.test(u)) return u;
      return 'https://' + u;
    };
    const upd = () => { preview.textContent = `[${text.value || '文字'}](${normUrl(url.value) || '网址'})`; };
    text.addEventListener('input', upd);
    url.addEventListener('input', upd);
    upd();
    const body = h('div', { class: 'form-grid' },
      field('文字', text),
      field('网址', url, '不写 https:// 也行'),
      field('或者链接到自己的笔记', noteSel),
      h('div', { class: 'cmd-preview' }, h('span', { class: 'lbl', text: 'Markdown 写法' }), preview),
    );
    return dialog({
      title: '插入链接 ⌘K', body,
      buttons: [{ label: '取消', value: 'cancel', cancel: true }, { label: '插入', value: 'ok', default: true }],
      beforeClose: v => {
        if (v !== 'ok') return true;
        if (!url.value.trim()) { Sound.play('beep'); url.focus(); return false; }
        return true;
      },
    }).then(v => {
      if (v !== 'ok') { S.ta?.focus(); return; }
      const label = text.value.trim() || url.value.trim();
      insertText(`[${label}](${normUrl(url.value)})`);
    });
  }

  /* ---------- 新建 / 存储 / 删除 ---------- */
  function newNoteCmd(o) {
    let cmd = `node tools/new-note.mjs ${o.category} ${shq(o.title || '文章标题')}`;
    if (o.slug) cmd += ` --slug ${o.slug}`;
    if (o.pdf) cmd += ` --pdf ${shq(o.pdf)}`;
    if (o.draft) cmd += ' --draft';
    if (o.box === 'private') cmd += ` && mv content/notes/${today()}-${o.slug || '<slug>'}.md content/private/`;
    return cmd;
  }

  async function newNoteDialog(preset = {}) {
    if (!(await confirmDiscard())) return;
    const o = {
      title: preset.title || '',
      category: preset.category || (S.filter.cat !== 'all' && cats().some(c => c.id === S.filter.cat) ? S.filter.cat : 'life'),
      slug: '',
      pdf: preset.pdf || '',
      draft: false,
      box: S.filter.cat === 'private' ? 'private' : 'notes',
    };
    const cmdEl = h('div', { class: 'x' });
    const upd = () => {
      const cmd = newNoteCmd(o);
      cmdEl.replaceChildren(...cmdNode(cmd, 'x').childNodes);
      setLive(cmd, '点「新建」时会运行');
    };
    const title = h('input', { type: 'text', value: o.title, placeholder: '比如：导数的几何意义', oninput: e => { o.title = e.target.value; upd(); } });
    const radios = h('div', { class: 'radios' }, cats().map(c => h('label', { class: 'check', title: c.desc || '' },
      h('input', { type: 'radio', name: 'nn-cat', checked: o.category === c.id, onchange: () => { o.category = c.id; upd(); } }), c.name)));
    const slug = h('input', { type: 'text', placeholder: '可不填，自动生成', oninput: e => { o.slug = e.target.value.trim(); upd(); } });
    const pdf = pdfSelect(o.pdf, v => { o.pdf = v; upd(); });
    const body = h('div', { class: 'form-grid' },
      field('标题', title),
      field('分类', radios),
      h('div', { class: 'two' }, field('网址名 slug', slug, '小写英文-连字符'), field('附带 PDF', pdf)),
      h('div', { class: 'radios' },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: e => { o.draft = e.target.checked; upd(); } }), '先存成草稿'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: o.box === 'private', onchange: e => { o.box = e.target.checked ? 'private' : 'notes'; upd(); } }), icon('lock', 1), '放进私密箱（不发布）'),
      ),
      h('div', { class: 'cmd-preview' }, h('span', { class: 'lbl', text: '等价的终端命令（边填边变）' }), cmdEl),
    );
    upd();
    const v = await dialog({
      title: '新笔记',
      body,
      buttons: [{ label: '取消', value: 'cancel', cancel: true }, { label: '新建', value: 'ok', default: true }],
      beforeClose: async val => {
        if (val !== 'ok') return true;
        if (!o.title.trim()) { Sound.play('beep'); title.focus(); return false; }
        if (o.slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(o.slug)) { Sound.play('beep'); toast('slug 只能有小写字母、数字和 -'); slug.focus(); return false; }
        return true;
      },
    });
    if (v !== 'ok') return;
    try {
      const res = await api('/api/note/create', {
        category: o.category, title: o.title.trim(), slug: o.slug || undefined, pdf: o.pdf || undefined, draft: o.draft, box: o.box,
      }, { label: `新建《${o.title.trim()}》` });
      Sound.play('success');
      await loadState().catch(() => {});
      S.filter.cat = 'all';
      S.filter.q = '';
      await openNote(res.file, res.box || o.box, { force: true });
      if (S.view === 'notes') { render(); }
      requestAnimationFrame(() => S.ta && S.ta.focus());
    } catch (e) { errorBox(e); }
  }

  async function saveNote() {
    const c = S.current;
    if (!c) return false;
    if (!c.meta.title.trim()) { Sound.play('beep'); toast('先给笔记起个标题'); return false; }
    if (c.meta.slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(c.meta.slug)) { Sound.play('beep'); toast('slug 只能有小写字母、数字和 -'); S.metaOpen = true; renderMeta(); return false; }
    if (!S.touchedUpdated) c.meta.updated = today();
    Sound.play('disk');
    try {
      const payload = { file: c.file, box: c.box, meta: { ...c.meta, title: c.meta.title.trim() }, body: c.body };
      if (c.targetBox !== c.box) payload.targetBox = c.targetBox;
      const res = await api('/api/note/save', payload, { label: `存储《${c.meta.title.trim()}》` });
      c.file = res.file || c.file;
      c.box = res.box || c.targetBox;
      c.targetBox = c.box;
      if (res.slug) c.meta.slug = res.slug;
      S.dirty = false;
      S.touchedUpdated = false;
      S.savedAt = Date.now();
      const summary = typeof res.buildResult === 'object' && res.buildResult ? (res.buildResult.summary || '') : (res.buildResult || '');
      if (summary) toast(`已存储 · ${summary}`);
      await loadState().catch(() => {});
      refreshNoteRows();
      renderMeta();
      renderStatus();
      flashSaveDisk();
      updateChrome();
      return true;
    } catch (e) {
      errorBox(e);
      return false;
    }
  }

  async function saveConfig(target) {
    const data = clean(S.cfg[target]);
    Sound.play('disk');
    try {
      await api('/api/config/save', { target, data }, { label: `存储 content/${target}.json` });
      S.cfgBase[target] = JSON.stringify(S.cfg[target]);
      S[target] = clone(S.cfg[target]);
      toast(`content/${target}.json 已存储 · 网站已重建`);
      Sound.play('success');
      render();
    } catch (e) { errorBox(e); }
  }

  function saveCurrent() {
    if (['site', 'toolbox', 'games'].includes(S.view)) {
      if (cfgDirty(S.view)) return saveConfig(S.view);
      toast('没有要存储的修改');
      return;
    }
    if (S.current) return saveNote();
    Sound.play('beep');
  }

  async function deleteNoteFlow(file, box, title) {
    const sure = await confirmBox(`把《${title || file}》扔进废纸篓？`,
      h('div', { class: 'd-text' },
        h('p', { text: box === 'private' ? '私密箱里的笔记不在 git 里，删了就找不回来。' : '终端里的 rm 没有后悔药——不过公开笔记还能从 git 历史里找回。' }),
        cmdNode(`rm content/${box}/${file} && node tools/build-site.mjs`, 'cmd-preview')),
      { icon: 'trashFull', ok: '扔掉', sound: 'beep' });
    if (!sure) return;
    try {
      await api('/api/note/delete', { file, box }, { label: `删除《${title || file}》` });
      Sound.play('trash');
      flashTrash();
      if (S.current && S.current.file === file && S.current.box === box) { S.current = null; S.dirty = false; }
      await loadState().catch(() => {});
      render();
    } catch (e) { errorBox(e); }
  }

  /* =====================================================================
   * 9. 资料视图（PDF + 照片）
   * ===================================================================== */
  function renderFiles() {
    const view = h('div', { class: 'files-view' });
    const head = h('div', { class: 'pane-head' },
      icon('folder', 1),
      h('h2', { text: '资料' }),
      h('span', { class: 'path', text: 'content/pdfs/ · content/images/' }),
      h('span', { class: 'grow' }),
      h('button', { class: 'btn small', type: 'button', onclick: pickImages }, icon('photo', 1), '上传照片…'),
      h('button', { class: 'btn small', type: 'button', onclick: () => $('#pickPdf').click() }, icon('page', 1), '上传 PDF…'),
    );
    const pdfRows = S.pdfs.length ? S.pdfs.map(p => {
      const used = S.notes.filter(n => n.pdf === p.name);
      return h('div', { class: 'pdf-row' },
        icon('page', 2),
        h('div', {}, h('div', { class: 'n', text: p.name }), h('div', { class: 's', text: used.length ? `挂在《${used.map(n => n.title).join('》《')}》` : '还没有笔记用它' })),
        h('span', { class: 's', text: p.size }),
        h('div', { class: 'acts' },
          h('button', { class: 'btn small', type: 'button', onclick: () => { S.previewPath = `/files/${encodeURIComponent(p.name)}`; go('preview'); } }, '看看'),
          S.current ? h('button', { class: 'btn small', type: 'button', onclick: () => { S.current.meta.pdf = p.name; markDirty(); go('notes'); toast(`已挂到《${S.current.meta.title}》`); } }, '挂到当前笔记') : null,
          h('button', { class: 'btn small', type: 'button', onclick: () => newNoteDialog({ pdf: p.name, category: S.site.pdfCategory || 'college', title: p.name.replace(/\.pdf$/i, '') }) }, '用它写笔记'),
        ),
      );
    }) : [h('div', { class: 'tape-empty', text: 'Notability / LaTeX 导出的 PDF 拖进来就行。' })];

    const tiles = S.images.length ? h('div', { class: 'img-grid' }, S.images.slice().reverse().map(img => h('div', { class: 'img-tile' },
      h('div', { class: 'thumb' }, h('img', { src: img.url, alt: img.name, loading: 'lazy' })),
      h('div', { class: 'cap', title: img.name, text: `${img.name} · ${img.size}` }),
      h('div', { class: 'acts' },
        h('button', { class: 'btn small', type: 'button', onclick: () => copyText(img.markdown) }, '复制'),
        h('button', {
          class: 'btn small', type: 'button', disabled: !S.current,
          title: S.current ? `插到《${S.current.meta.title}》光标处` : '先打开一篇笔记',
          onclick: () => {
            go('notes');
            requestAnimationFrame(() => { insertText(img.markdown + '\n'); Sound.play('shutter'); });
          },
        }, '插入'),
      ),
    ))) : h('div', { class: 'tape-empty', text: '照片可以拖到这里，或者在写笔记时直接 ⌘V 粘贴截图。' });

    view.append(head, h('div', { class: 'scroll' },
      h('div', { class: 'section' }, h('h3', { text: `PDF 讲义（${S.pdfs.length}）` }), ...pdfRows),
      h('div', { class: 'section' }, h('h3', { text: `照片（${S.images.length}）` }), tiles),
    ));

    let depth = 0;
    view.addEventListener('dragenter', e => { if ([...e.dataTransfer.types].includes('Files')) { depth++; view.classList.add('drop'); } });
    view.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) view.classList.remove('drop'); });
    view.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
    view.addEventListener('drop', e => {
      depth = 0;
      view.classList.remove('drop');
      const files = [...(e.dataTransfer?.files || [])];
      if (!files.length) return;
      e.preventDefault();
      const imgs = files.filter(f => f.type.startsWith('image/'));
      const pdf = files.find(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      if (imgs.length) uploadLooseImages(imgs);
      if (pdf) uploadPdfFlow(pdf);
    });
    return view;
  }

  async function uploadPdfFlow(file, { attach = false } = {}) {
    if (file.size > 60 * 1024 * 1024) { errorBox(new Error('PDF 超过 60 MB，先压缩一下吧')); return; }
    const o = {
      createNote: !attach,
      title: file.name.replace(/\.pdf$/i, ''),
      category: S.site.pdfCategory || 'college',
    };
    const cmdEl = h('div', { class: 'x' });
    const upd = () => {
      let cmd = `cp ~/Downloads/${shq(file.name)} content/pdfs/`;
      if (o.createNote) cmd += ` && node tools/new-note.mjs ${o.category} ${shq(o.title || '标题')} --pdf ${shq(file.name)}`;
      cmd += ' && node tools/build-site.mjs';
      cmdEl.replaceChildren(...cmdNode(cmd, 'x').childNodes);
    };
    const titleIn = h('input', { type: 'text', value: o.title, oninput: e => { o.title = e.target.value; upd(); } });
    const catSel = h('select', { onchange: e => { o.category = e.target.value; upd(); } }, cats().map(c => h('option', { value: c.id, text: c.name })));
    catSel.value = o.category;
    const noteFields = h('div', { class: 'two', hidden: !o.createNote }, field('笔记标题', titleIn), field('分类', catSel));
    const body = h('div', { class: 'form-grid' },
      h('div', { class: 'd-text' }, h('b', { text: file.name }), h('p', { text: `${Math.max(1, Math.round(file.size / 1024))} KB · 会放进 content/pdfs/` })),
      attach && S.current ? h('p', { text: `上传后挂到《${S.current.meta.title}》。` }) : null,
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: o.createNote, onchange: e => { o.createNote = e.target.checked; noteFields.hidden = !o.createNote; upd(); } }), '顺便新建一篇笔记来介绍它'),
      noteFields,
      h('div', { class: 'cmd-preview' }, h('span', { class: 'lbl', text: '等价的终端命令（假设 PDF 在「下载」里）' }), cmdEl),
    );
    upd();
    const v = await dialog({ title: '上传 PDF', body, buttons: [{ label: '取消', value: 'cancel', cancel: true }, { label: '上传', value: 'ok', default: true }] });
    if (v !== 'ok') return;
    try {
      const dataBase64 = await fileToBase64(file);
      Sound.play('disk');
      const payload = { name: file.name, dataBase64 };
      if (o.createNote) Object.assign(payload, { createNote: true, title: o.title.trim() || file.name, category: o.category });
      const res = await api('/api/upload/pdf', payload, { label: `上传 ${file.name}` });
      Sound.play('success');
      toast(`${res.name || file.name} 已放进 content/pdfs/`);
      if (attach && S.current && !o.createNote) {
        S.current.meta.pdf = res.name || file.name;
        markDirty();
        renderMeta();
        schedulePreview();
      }
      await loadState().catch(() => {});
      if (res.createdNote) await openNote(res.createdNote.file, res.createdNote.box || 'notes');
      else if (S.view === 'files') render();
    } catch (e) { errorBox(e); }
  }

  /* =====================================================================
   * 10. 配置表单（site / toolbox / games）
   * ===================================================================== */
  const SCHEMAS = {
    site: {
      title: '网站信息', file: 'content/site.json',
      fields: [
        { k: 'title', label: '站名' },
        { k: 'cnSubtitle', label: '中文副标题' },
        { k: 'tagline', label: '一句话标签' },
        { k: 'author', label: '作者' },
        { k: 'intro', label: '首页自我介绍', type: 'area', wide: true },
        { k: 'aboutLead', label: '「关于」页开头', type: 'area', wide: true },
        {
          k: 'motto', label: '扉页题记 · Epigraph', type: 'group', cls: 'epigraph', fields: [
            { k: 'lines', label: '诗行', hint: '一行一句', type: 'lines', wide: true, rows: 4 },
            { k: 'en', label: '英文', wide: true },
            { k: 'by', label: '出处' },
            { k: 'note', label: '点开后跳到的笔记', hint: '/notes/…' },
          ],
        },
        { k: 'aboutFocus', label: '关注方向', hint: '一行一条', type: 'lines', wide: true, rows: 4 },
        { k: 'pdfCategory', label: 'PDF 笔记默认分类', type: 'select', options: () => cats().map(c => [c.id, c.name]) },
        { k: 'categories', label: '五个分类', type: 'list', fixed: true, titleKey: 'name', item: [{ k: 'id', label: 'ID', readonly: true }, { k: 'name', label: '名称' }, { k: 'desc', label: '一句话说明', wide: true }] },
        {
          k: 'socials', label: '社交账号', type: 'list', titleKey: 'label', blank: { id: 'new', label: '新平台', handle: '', url: '', active: false, note: '' },
          badge: it => (it.active ? '显示中' : '隐藏'),
          item: [
            { k: 'active', label: '在网站上显示', type: 'bool', wide: true },
            { k: 'label', label: '平台' }, { k: 'handle', label: '账号' }, { k: 'url', label: '链接', wide: true }, { k: 'note', label: '备注' }, { k: 'id', label: 'ID' },
          ],
        },
        {
          k: 'emails', label: '邮箱', type: 'list', titleKey: 'label', blank: { id: 'new', label: '新邮箱', badge: '', user: '', domain: '' },
          badge: it => it.badge || '',
          item: [{ k: 'label', label: '名称' }, { k: 'badge', label: '小标签' }, { k: 'user', label: '用户名', hint: '＠ 前面' }, { k: 'domain', label: '域名', hint: '＠ 后面' }, { k: 'id', label: 'ID' }],
        },
      ],
    },
    toolbox: {
      title: '工具箱', file: 'content/toolbox.json',
      fields: [
        { k: 'intro', label: '开头一句', type: 'area', wide: true, rows: 2 },
        {
          k: 'groups', label: '分组', type: 'list', titleKey: 'title', blank: { id: 'new-group', title: '新分组', desc: '', items: [] },
          badge: it => `${(it.items || []).length} 个工具`,
          item: [
            { k: 'title', label: '分组名' }, { k: 'desc', label: '说明' }, { k: 'id', label: 'ID' },
            {
              k: 'items', label: '工具', type: 'list', titleKey: 'name', collapsed: true, blank: { name: '新工具', tag: '', summary: '' },
              badge: it => it.tag || '',
              item: [
                { k: 'name', label: '名字' }, { k: 'tag', label: '小标签' },
                { k: 'summary', label: '一句话介绍', wide: true },
                { k: 'url', label: '官网', opt: true, hint: '可空' }, { k: 'guide', label: '我的教程', opt: true, hint: '/notes/…' },
              ],
            },
          ],
        },
      ],
    },
    games: {
      title: '游戏架', file: 'content/games.json',
      fields: [
        { k: 'intro', label: '开头一句', type: 'area', wide: true, rows: 2 },
        {
          k: 'items', label: '游戏', type: 'list', titleKey: 'title',
          blank: { id: 'new-game', title: '新游戏', badge: '', summary: '', tech: [], primaryLabel: '试玩 →', primaryUrl: '/games/' },
          badge: it => it.badge || '',
          item: [
            { k: 'title', label: '名字' }, { k: 'badge', label: '小标签' }, { k: 'id', label: 'ID' },
            { k: 'summary', label: '一句话介绍', wide: true },
            { k: 'tech', label: '技术', type: 'csv', hint: '逗号分开', wide: true },
            { k: 'primaryLabel', label: '主按钮文字' }, { k: 'primaryUrl', label: '主按钮链接' },
            { k: 'secondaryLabel', label: '次按钮文字', opt: true, hint: '可空' }, { k: 'secondaryUrl', label: '次按钮链接', opt: true, hint: '可空' },
          ],
        },
      ],
    },
  };

  const collapsedState = new WeakMap();

  function clean(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function renderConfig(target) {
    const schema = SCHEMAS[target];
    if (!S.cfg[target]) {
      S.cfg[target] = clone(S[target]) || {};
      S.cfgBase[target] = JSON.stringify(S.cfg[target]);
    }
    const work = S.cfg[target];
    const peek = h('pre', { class: 'json-peek', hidden: !S.jsonPeek });
    const saveBtn = h('button', { class: 'btn small default', type: 'button', onclick: () => saveConfig(target) }, '存储');
    const revertBtn = h('button', { class: 'btn small', type: 'button', onclick: () => { S.cfg[target] = null; render(); Sound.play('trash'); } }, '还原');
    const onChange = () => {
      const d = cfgDirty(target);
      saveBtn.disabled = !d;
      revertBtn.disabled = !d;
      if (S.jsonPeek) peek.textContent = JSON.stringify(work, null, 2);
      updateChrome();
    };
    const peekBtn = h('button', {
      class: 'btn small' + (S.jsonPeek ? ' pressed' : ''), type: 'button', title: '看看表单背后真正的 JSON',
      onclick: e => { S.jsonPeek = !S.jsonPeek; e.currentTarget.classList.toggle('pressed', S.jsonPeek); peek.hidden = !S.jsonPeek; onChange(); },
    }, '{ } JSON');
    const head = h('div', { class: 'pane-head' },
      icon(VIEWS.find(v => v.id === target).icon, 1),
      h('h2', { text: schema.title }),
      h('span', { class: 'path', text: schema.file }),
      h('span', { class: 'grow' }),
      peekBtn, revertBtn, saveBtn,
    );
    const form = h('div', { class: 'form' }, formGrid(schema.fields, work, onChange));
    const view = h('div', { class: 'preview-view' }, head, h('div', { class: 'scroll' }, form, peek));
    onChange();
    return view;
  }

  function formGrid(fields, obj, onChange) {
    const grid = h('div', { class: 'fgrid' });
    for (const f of fields) grid.append(fieldFor(f, obj, onChange));
    return grid;
  }

  function fieldFor(f, obj, onChange) {
    const type = f.type || 'text';
    const setVal = v => {
      if (f.opt && v === '') delete obj[f.k];
      else obj[f.k] = v;
      onChange();
    };
    if (type === 'group') {
      if (!obj[f.k] || typeof obj[f.k] !== 'object') obj[f.k] = {};
      return h('div', { class: 'fieldset wide ' + (f.cls || '') }, h('div', { class: 'legend', text: f.label }), formGrid(f.fields, obj[f.k], onChange));
    }
    if (type === 'list') return listFor(f, obj, onChange);
    if (type === 'bool') {
      return h('label', { class: 'check' + (f.wide ? ' wide' : '') }, h('input', { type: 'checkbox', checked: !!obj[f.k], onchange: e => { obj[f.k] = e.target.checked; onChange(); Sound.play('toggle'); } }), f.label);
    }
    let input;
    if (type === 'area') {
      input = h('textarea', { rows: f.rows || 3, value: obj[f.k] ?? '', oninput: e => setVal(e.target.value) });
    } else if (type === 'lines') {
      input = h('textarea', { rows: f.rows || 3, value: (obj[f.k] || []).join('\n'), oninput: e => setVal(e.target.value.split('\n').map(s => s.trim()).filter(Boolean)) });
    } else if (type === 'csv') {
      input = h('input', { type: 'text', value: (obj[f.k] || []).join(', '), oninput: e => setVal(e.target.value.split(/[,，]/).map(s => s.trim()).filter(Boolean)) });
    } else if (type === 'select') {
      input = h('select', { onchange: e => setVal(e.target.value) }, f.options().map(([v, l]) => h('option', { value: v, text: l })));
      input.value = obj[f.k] ?? '';
    } else {
      input = h('input', { type: 'text', value: obj[f.k] ?? '', readOnly: !!f.readonly, oninput: e => setVal(e.target.value) });
    }
    return h('label', { class: 'field' + (f.wide ? ' wide' : '') }, h('span', {}, f.label, f.hint ? h('small', { text: ' ' + f.hint }) : null), input);
  }

  function listFor(f, parent, onChange) {
    if (!Array.isArray(parent[f.k])) parent[f.k] = [];
    const arr = parent[f.k];
    const legend = h('div', { class: 'legend' });
    const list = h('div', { class: 'list' });
    const wrapEl = h('div', { class: 'fieldset wide' }, legend, list);
    const redraw = () => {
      legend.textContent = `${f.label}（${arr.length}）`;
      list.replaceChildren(...arr.map((item, i) => cardFor(item, i)));
    };
    const cardFor = (item, i) => {
      if (!collapsedState.has(item)) collapsedState.set(item, !!f.collapsed);
      const ct = h('span', { class: 'ct' });
      const badge = h('span', { class: 'chip' });
      const paintHead = () => {
        ct.textContent = item[f.titleKey] || '（未命名）';
        const b = f.badge ? f.badge(item) : '';
        badge.textContent = b;
        badge.hidden = !b;
      };
      paintHead();
      const card = h('div', { class: 'card' + (collapsedState.get(item) ? ' collapsed' : '') });
      const tog = h('button', {
        type: 'button', class: 'disclose' + (collapsedState.get(item) ? '' : ' open'),
        onclick: () => {
          const now = !collapsedState.get(item);
          collapsedState.set(item, now);
          card.classList.toggle('collapsed', now);
          tog.classList.toggle('open', !now);
        },
      });
      const move = d => {
        const j = i + d;
        if (j < 0 || j >= arr.length) { Sound.play('beep'); return; }
        [arr[i], arr[j]] = [arr[j], arr[i]];
        redraw();
        onChange();
      };
      const headEl = h('div', { class: 'card-head' }, tog, ct, badge,
        f.fixed ? null : h('button', { type: 'button', class: 'ico', title: '上移', onclick: () => move(-1) }, '↑'),
        f.fixed ? null : h('button', { type: 'button', class: 'ico', title: '下移', onclick: () => move(1) }, '↓'),
        f.fixed ? null : h('button', {
          type: 'button', class: 'ico', title: '删除',
          onclick: () => { arr.splice(i, 1); Sound.play('trash'); redraw(); onChange(); },
        }, '✕'),
      );
      const bodyEl = h('div', { class: 'card-body' }, formGrid(f.item, item, () => { paintHead(); onChange(); }));
      card.append(headEl, bodyEl);
      return card;
    };
    redraw();
    if (!f.fixed) {
      wrapEl.append(h('div', { class: 'add-row' }, h('button', {
        class: 'btn small', type: 'button',
        onclick: () => {
          const item = clone(f.blank || {});
          arr.push(item);
          collapsedState.set(item, false);
          redraw();
          onChange();
        },
      }, `＋ 新增${f.label}`)));
    }
    return wrapEl;
  }

  /* =====================================================================
   * 11. 网站预览
   * ===================================================================== */
  function renderPreview() {
    const origin = previewOrigin();
    const frame = h('iframe', { class: 'site-frame', title: 'Notebook J 网站预览' });
    const urlIn = h('input', { type: 'text', value: S.previewPath });
    const goPath = p => {
      if (!p.startsWith('/')) p = '/' + p;
      S.previewPath = p;
      urlIn.value = p;
      frame.src = origin + p;
      updateLive();
    };
    urlIn.addEventListener('keydown', e => { if (e.key === 'Enter') goPath(urlIn.value.trim() || '/'); });
    frame.src = origin + S.previewPath;
    const links = [['首页', '/'], ['工具箱', '/toolbox/'], ['游戏', '/games/'], ['关于', '/about/']];
    const c = S.current;
    return h('div', { class: 'preview-view' },
      h('div', { class: 'urlbar' },
        icon('eye', 1),
        h('span', { class: 'origin', text: origin }),
        urlIn,
        h('button', { class: 'btn small', type: 'button', onclick: () => goPath(urlIn.value.trim() || '/') }, '前往'),
        h('button', { class: 'btn small', type: 'button', onclick: () => { frame.src = frame.src; } }, '刷新'),
        h('button', { class: 'btn small', type: 'button', onclick: () => openExternal('browser', origin + S.previewPath) }, '用浏览器打开'),
      ),
      h('div', { class: 'quicklinks' },
        links.map(([l, p]) => h('button', { class: 'btn small', type: 'button', onclick: () => goPath(p) }, l)),
        c && c.meta.slug ? h('button', { class: 'btn small', type: 'button', onclick: () => goPath(`/notes/${c.meta.slug}`) }, `《${c.meta.title}》`) : null,
        h('span', { class: 'inactive-note', text: '　草稿和私密箱不会出现在这里 · 改完先 ⌘S 存储' }),
      ),
      h('div', { class: 'site-frame-wrap' }, frame),
    );
  }

  /* =====================================================================
   * 12. 构建 + 发布
   * ===================================================================== */
  function deployCmd() {
    const host = S.vpsHost.trim();
    return `HOUSE_VPS_HOST=${host ? shq(host) : '<服务器>'} ./tools/publish-site.sh${S.withServer ? ' --with-server' : ''}`;
  }

  async function runBuild() {
    Sound.play('disk');
    try {
      const res = await api('/api/build', {}, { label: '构建 + 隐私检查' });
      S.lastBuild = res;
      if (res.clean !== false) { Sound.play('success'); toast(`构建完成 · ${res.summary || '一切干净'}`); }
      else { Sound.play('error'); toast(`发现 ${(res.findings || []).length} 处可能泄露隐私的地方`); }
    } catch (e) {
      S.lastBuild = { ok: false, clean: false, error: e.message, findings: e.data?.findings || [] };
      errorBox(e);
    }
    if (S.view === 'publish') render();
  }

  async function runDeploy() {
    const host = S.vpsHost.trim();
    if (!host) { Sound.play('beep'); toast('先填服务器（ssh 别名）'); $('#vpsHostIn')?.focus(); return; }
    localStorage.setItem('nj.vpsHost', host);
    const sure = await confirmBox(`把网站同步到 ${host}？`, h('div', { class: 'd-text' },
      h('p', { text: S.deployMode === 'terminal' ? '会打开「终端」，你可以看着它一步步跑。' : '会在后台静默执行（需要 SSH 免密）。' }),
      cmdNode(deployCmd(), 'cmd-preview')), { icon: 'rocket', ok: '发布' });
    if (!sure) return;
    Sound.play('disk');
    try {
      const res = await api('/api/deploy', { vpsHost: host, withServer: S.withServer, mode: S.deployMode }, { label: `发布到 ${host}` });
      S.lastDeploy = res;
      if (res.sshKeySetupCommand) S.sshKeySetupCommand = res.sshKeySetupCommand;
      Sound.play('success');
      toast(res.method === 'terminal-opened' ? '已在终端里开始发布' : '发布完成！');
    } catch (e) {
      S.lastDeploy = { ok: false, output: e.data?.output || e.message, command: e.data?.command, sshKeySetupCommand: e.data?.sshKeySetupCommand };
      if (e.data?.sshKeySetupCommand) S.sshKeySetupCommand = e.data.sshKeySetupCommand;
      errorBox(e);
    }
    if (S.view === 'publish') render();
  }

  function learnRow(cmd, text) {
    return h('div', { class: 'pipe' },
      h('button', { class: 'btn small', type: 'button', title: '复制', onclick: () => copyText(cmd) }, '⧉'),
      h('div', {}, h('code', { text: cmd }), h('div', { text })),
    );
  }

  function renderPublish() {
    const b = S.lastBuild;
    const hostRaw = S.vpsHost.trim();
    const host = hostRaw ? shq(hostRaw) : '<服务器>';
    const keyReady = !!S.state?.deploy?.sshKeyReady;

    let buildResult = null;
    if (b) {
      if (b.clean !== false && b.ok !== false) {
        buildResult = h('div', { class: 'result' }, icon('happy', 2), h('div', { class: 'r-text' },
          h('b', { text: '干净！可以放心发布。' }),
          h('span', { text: b.summary || '' }),
          b.durationMs != null ? h('span', { class: 'inactive-note', text: `用时 ${b.durationMs} ms` }) : null));
      } else {
        const rows = (b.findings || []).map(f => h('tr', {}, h('td', { text: `${f.file}:${f.line}` }), h('td', { text: f.rule })));
        buildResult = h('div', { class: 'result' }, icon('bomb', 3), h('div', { class: 'r-text' },
          h('b', { text: b.error ? '构建没通过' : `发现 ${(b.findings || []).length} 处可能泄露隐私` }),
          b.error ? h('span', { text: b.error }) : h('span', { text: '改掉这些地方再发布（真实 IP、邮箱、密钥、本机路径……）。' }),
          rows.length ? h('table', { class: 'findings' }, rows) : null));
      }
    }

    const hostIn = h('input', {
      type: 'text', id: 'vpsHostIn', value: S.vpsHost, placeholder: 'my-vps（~/.ssh/config 里的别名）',
      oninput: e => { S.vpsHost = e.target.value; updateLive(); deployCode.replaceChildren(...cmdNode(deployCmd(), 'x').childNodes); },
      onchange: e => localStorage.setItem('nj.vpsHost', e.target.value.trim()),
    });
    const deployCode = h('div', { class: 'x' }, ...cmdNode(deployCmd(), 'x').childNodes);
    const refreshCmd = () => { deployCode.replaceChildren(...cmdNode(deployCmd(), 'x').childNodes); updateLive(); };

    const d = S.lastDeploy;
    const deployOut = d ? h('div', { class: 'form-grid' },
      h('div', { class: 'keystate' }, h('span', { class: 'lamp' + (d.ok !== false ? ' on' : '') }),
        d.ok === false ? '没成功，看看输出' : (d.method === 'terminal-opened' ? '已交给终端执行' : '已通过 SSH 免密同步')),
      d.output ? h('pre', { class: 'crt', text: d.output }) : null,
    ) : null;

    return h('div', { class: 'preview-view' },
      h('div', { class: 'pane-head' }, icon('rocket', 1), h('h2', { text: '发布' }), h('span', { class: 'path', text: './tools/publish-site.sh' }), h('span', { class: 'grow' }),
        h('button', { class: 'btn small', type: 'button', onclick: () => openExternal('browser', previewOrigin() + '/') }, '先在浏览器看看')),
      h('div', { class: 'scroll' }, h('div', { class: 'publish' },

        h('section', { class: 'step' },
          h('div', { class: 'step-head' }, h('span', { class: 'num', text: '1' }), h('h3', { text: '构建 + 隐私检查' }),
            h('button', { class: 'btn small default', type: 'button', onclick: runBuild }, '开始检查 ⇧⌘B')),
          h('div', { class: 'step-body' },
            h('p', { text: '把所有笔记重新生成网页，再扫一遍有没有不小心写进去的 IP、邮箱、密钥和本机路径。' }),
            buildResult,
            h('div', { class: 'pipeline' },
              learnRow('node tools/build-site.mjs', '只构建：content/ → site/'),
              learnRow('./tools/publish-site.sh', '构建 + 隐私扫描（没填服务器时到此为止）'),
            ),
          ),
        ),

        h('section', { class: 'step' },
          h('div', { class: 'step-head' }, h('span', { class: 'num', text: '2' }), h('h3', { text: 'SSH 钥匙（只用配一次）' }),
            h('span', { class: 'keystate' }, h('span', { class: 'lamp' + (keyReady ? ' on' : '') }), keyReady ? '免密已就绪' : '还没检测到免密')),
          h('div', { class: 'step-body' },
            field('服务器', hostIn, '写 ssh 别名最方便'),
            h('div', { class: 'pipeline' },
              learnRow('ssh-keygen -t ed25519', '① 本机还没有钥匙？先生成一对（一路回车即可）'),
              learnRow(S.sshKeySetupCommand || `ssh-copy-id ${host}`, '② 把公钥装到服务器：最后一次输密码'),
              learnRow(`ssh -o BatchMode=yes ${host} true`, '③ 测试：不问密码、直接结束 = 免密成功'),
            ),
          ),
        ),

        h('section', { class: 'step' },
          h('div', { class: 'step-head' }, h('span', { class: 'num', text: '3' }), h('h3', { text: '同步上线' }),
            h('button', { class: 'btn small default', type: 'button', onclick: runDeploy }, '发布 ▸')),
          h('div', { class: 'step-body' },
            h('div', { class: 'radios' },
              h('label', { class: 'check' }, h('input', { type: 'radio', name: 'dmode', checked: S.deployMode === 'auto', onchange: () => { S.deployMode = 'auto'; } }), '自动（SSH 免密，后台跑完给我看结果）'),
              h('label', { class: 'check' }, h('input', { type: 'radio', name: 'dmode', checked: S.deployMode === 'terminal', onchange: () => { S.deployMode = 'terminal'; } }), '打开终端（我想亲眼看它跑）'),
            ),
            h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: S.withServer, onchange: e => { S.withServer = e.target.checked; refreshCmd(); } }), '连 server/ 代码一起同步（--with-server，一般不用）'),
            h('div', { class: 'cmd-preview' }, h('span', { class: 'lbl', text: '会运行的命令' }), deployCode),
            deployOut,
            h('div', { class: 'fieldset' }, h('div', { class: 'legend', text: '这条命令背后发生了什么' }),
              h('div', { class: 'pipeline' },
                h('div', { class: 'pipe' }, h('span', { class: 'd', text: '①' }), h('div', {}, h('code', { text: 'node tools/build-site.mjs' }), h('div', { text: '重新生成网页' }))),
                h('div', { class: 'pipe' }, h('span', { class: 'd', text: '②' }), h('div', {}, h('code', { text: 'privacy-scan → content/ site/' }), h('div', { text: '扫描隐私，有问题立刻停下，不会上传' }))),
                h('div', { class: 'pipe' }, h('span', { class: 'd', text: '③' }), h('div', {}, h('code', { text: `tar -czf - site | ssh ${host} "tar -xzf - …"` }), h('div', { text: '本机打包 → 管道 | → 服务器那头直接解包。一个箭头完成上传' }))),
              ),
            ),
          ),
        ),
      )),
    );
  }

  /* =====================================================================
   * 13. 关于 / 桌面
   * ===================================================================== */
  function aboutBox() {
    const priv = S.notes.filter(n => n.box === 'private').length;
    const used = Math.min(100, Math.round((S.notes.length / 120) * 100));
    const bar = h('div', { class: 'mem-bar' }, h('i', {}));
    bar.firstChild.style.width = `${Math.max(3, used)}%`;
    const body = h('div', { class: 'd-text about' },
      icon('happy', 3),
      h('h2', { text: 'Notebook J' }),
      h('div', { class: 'ver', text: 'J 号笔记本 · Studio 1.0 · 2026' }),
      h('table', {},
        h('tr', {}, h('td', { text: '笔记' }), h('td', { text: `${S.notes.length} 篇${priv ? `（私密 ${priv}）` : ''}` })),
        h('tr', {}, h('td', { text: 'PDF' }), h('td', { text: `${S.pdfs.length} 份` })),
        h('tr', {}, h('td', { text: '照片' }), h('td', { text: `${S.images.length} 张` })),
        h('tr', {}, h('td', { text: '学会的命令' }), h('td', { text: `${learned.size} 条` })),
      ),
      bar,
      h('p', { class: 'inactive-note', text: `笔记本写满了 ${used}%（按 120 篇算）` }),
      h('p', { class: 'inactive-note', text: '像素图标手绘 · 声音全部用 Web Audio 现场合成 · 零网络请求' }),
    );
    dialog({ body, buttons: [{ label: '好', value: 'ok', default: true }], sound: 'zoom' });
  }

  function deskIcon(id, ic, label, onOpen) {
    const el = $(id);
    el.replaceChildren(icon(ic, 2), h('span', { text: label }));
    el.addEventListener('click', () => {
      document.querySelectorAll('.desk-icon').forEach(x => x.classList.toggle('selected', x === el));
    });
    el.addEventListener('dblclick', onOpen);
    return el;
  }

  function flashTrash() {
    const t = $('#iconTrash');
    t.replaceChildren(icon('trashFull', 2), h('span', { text: '废纸篓' }));
    setTimeout(() => t.replaceChildren(icon('trash', 2), h('span', { text: '废纸篓' })), 1800);
  }

  function buildDesk() {
    deskIcon('#iconDisk', 'disk', 'Notebook J', () => openMainWin());
    deskIcon('#iconRepo', 'folder', '仓库', () => openExternal('finder'));
    deskIcon('#iconTerm', 'terminal', '终端', () => openExternal('terminal'));
    const trash = deskIcon('#iconTrash', 'trash', '废纸篓', () => toast('废纸篓是空的——删除走的是 rm，没有回收站哦'));
    trash.addEventListener('dragover', e => {
      if ([...e.dataTransfer.types].includes('application/x-nj-note')) { e.preventDefault(); trash.classList.add('drop'); }
    });
    trash.addEventListener('dragleave', () => trash.classList.remove('drop'));
    trash.addEventListener('drop', e => {
      trash.classList.remove('drop');
      const raw = e.dataTransfer.getData('application/x-nj-note');
      if (!raw) return;
      e.preventDefault();
      try {
        const n = JSON.parse(raw);
        deleteNoteFlow(n.file, n.box, n.title);
      } catch { /* 忽略 */ }
    });
    $('#mainClose').addEventListener('click', () => {
      if (anyDirty()) { Sound.play('beep'); toast('还有没存储的修改，先 ⌘S'); return; }
      zoomAnim($('#mainWin'), $('#iconDisk'));
      $('#mainWin').classList.add('closed');
      toast('双击右边的「Notebook J」硬盘图标再打开');
    });
    $('#tapeClose').addEventListener('click', toggleTape);
    $('#liveCopy').addEventListener('click', () => copyText(liveCommand));
    const liveCmd = $('#liveCmd');
    liveCmd.title = '点一下复制';
    liveCmd.addEventListener('click', () => copyText(liveCommand));
    wireTapeGrip();
    applyTapeHeight();
    window.addEventListener('resize', debounce(applyTapeHeight, 120));
  }

  function toggleTape() {
    $('#tapeWin').classList.toggle('shut');
    $('#tapeClose').classList.remove('pressed');
    applyTapeHeight();
  }

  const TAPE_H_KEY = 'nj.tape.h';
  function applyTapeHeight() {
    const win = $('#tapeWin');
    if (win.classList.contains('shut')) { win.style.height = ''; return; }
    const saved = parseInt(localStorage.getItem(TAPE_H_KEY) || '', 10);
    if (saved) win.style.height = `${Math.max(22, Math.min(saved, Math.round(innerHeight * 0.5)))}px`;
  }

  function wireTapeGrip() {
    const win = $('#tapeWin');
    const grip = h('div', { class: 'tape-grip', title: '拖动调整高度' });
    win.prepend(grip);
    let startY = 0;
    let startH = 0;
    const move = e => {
      const max = Math.round(innerHeight * 0.5);
      const next = Math.max(22, Math.min(max, startH - (e.clientY - startY)));
      win.style.height = `${next}px`;
    };
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      win.classList.remove('dragging');
      localStorage.setItem(TAPE_H_KEY, String(parseInt(win.style.height, 10) || 168));
    };
    grip.addEventListener('mousedown', e => {
      e.preventDefault();
      if (win.classList.contains('shut')) return;
      startY = e.clientY;
      startH = win.getBoundingClientRect().height;
      win.classList.add('dragging');
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
  }

  function openMainWin() {
    const win = $('#mainWin');
    if (!win.classList.contains('closed')) return;
    zoomAnim($('#iconDisk'), win);
    setTimeout(() => win.classList.remove('closed'), 260);
  }

  /** 经典「矩形缩放」开窗动画：一串虚线框从 A 飞到 B */
  function zoomAnim(fromEl, toEl) {
    const layer = $('#zoomLayer');
    const a = fromEl.getBoundingClientRect();
    const b = toEl.getBoundingClientRect();
    const from = a.width ? a : { left: innerWidth / 2 - 20, top: innerHeight / 2 - 20, width: 40, height: 40 };
    Sound.play('zoom');
    const steps = 7;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const r = h('div', { class: 'zoom-rect' });
      r.style.left = `${from.left + (b.left - from.left) * t}px`;
      r.style.top = `${from.top + (b.top - from.top) * t}px`;
      r.style.width = `${from.width + (b.width - from.width) * t}px`;
      r.style.height = `${from.height + (b.height - from.height) * t}px`;
      r.style.opacity = '0';
      layer.append(r);
      setTimeout(() => { r.style.opacity = '1'; }, i * 28);
      setTimeout(() => r.remove(), i * 28 + 120);
    }
  }

  /* =====================================================================
   * 14. 键盘 / 声音 / 全局事件
   * ===================================================================== */
  const TYPABLE = /^(text|search|url|date|email|number|)$/;

  document.addEventListener('keydown', e => {
    // 打字声
    const tgt = e.target;
    if (!e.metaKey && !e.ctrlKey && (tgt.tagName === 'TEXTAREA' || (tgt.tagName === 'INPUT' && TYPABLE.test(tgt.type || '')))
      && !['Shift', 'Meta', 'Alt', 'Control', 'CapsLock', 'Escape'].includes(e.key)) {
      Sound.key(e.key);
    }
  });

  document.addEventListener('keydown', e => {
    if (!document.body.classList.contains('booted')) return;

    // 对话框优先
    if (dialogs.length) {
      const top = dialogs[dialogs.length - 1];
      if (e.key === 'Escape') {
        e.preventDefault();
        const cancel = top.buttons.find(b => b.cancel) || top.buttons.find(b => b.default) || top.buttons[0];
        top.close(cancel.value);
      } else if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'SELECT') {
        const def = top.buttons.find(b => b.default);
        if (def) { e.preventDefault(); top.close(def.value); }
      }
      return;
    }
    if (e.key === 'Escape' && openDrop) { closeDrop(); return; }

    if (!(e.metaKey || e.ctrlKey)) return;
    const k = e.key.toLowerCase();
    const run = fn => { e.preventDefault(); fn(); };
    if (k === 's') return run(saveCurrent);
    if (k === 'n') return run(() => newNoteDialog());
    if (k === 'b' && e.shiftKey) return run(runBuild);   // ⌘R stays the native "reload"
    if (k === '\\') return run(cycleMode);
    if (/^[1-7]$/.test(e.key)) return run(() => go(VIEWS[Number(e.key) - 1].id));
    if (!inEditor()) return;
    if (k === 'k') return run(linkDialog);
    if (k === 'b') return run(() => wrap('**', '**', '重点'));
    if (k === 'i' && e.shiftKey) return run(imageDialog);
    if (k === 'i') return run(() => wrap('*', '*', '强调'));
    if (k === 'm' && e.shiftKey) return run(mathBlock);
    if (k === 'm') return run(() => wrap('$', '$', 'x^2'));
    if (k === 'e') return run(() => wrap('`', '`', 'code'));
    if (k === 'c' && e.shiftKey) return run(() => codeBlock('js'));
  });

  // 按钮咔哒声
  document.addEventListener('pointerdown', e => {
    const b = e.target.closest('button, select, input[type=checkbox], input[type=radio]');
    if (!b || b.closest('.menubar') || b.classList.contains('mi')) return;
    Sound.play('click');
  });

  // 文件掉在别处时，别让 WebView 跳走
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());

  window.addEventListener('beforeunload', e => {
    if (anyDirty()) { e.preventDefault(); e.returnValue = ''; }
  });

  $('#pickPdf').addEventListener('change', e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) uploadPdfFlow(f, { attach: inEditor() });
  });

  // 给 Swift 外壳用：关窗前问一下有没有没存的
  window.NotebookJ = {
    hasUnsavedChanges: () => anyDirty(),
    save: () => saveCurrent(),
  };

  /* =====================================================================
   * 15. 开机
   * ===================================================================== */
  async function boot() {
    $('#bootIcon').innerHTML = PX.svg('happy', 5);
    buildMenubar();
    buildRail();
    buildDesk();
    renderTape();
    setInterval(() => { const el = $('#mClock'); if (el) el.textContent = clock(); }, 10000);

    const statePromise = loadState().then(() => null, err => err);
    Sound.ensure();

    const btn = $('#bootBtn');
    let started = false;
    const start = async () => {
      if (started) return;
      started = true;
      document.removeEventListener('keydown', keyStart);
      await Sound.unlock();
      proceed();
    };
    const keyStart = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start(); } };
    btn.addEventListener('click', start);
    document.addEventListener('keydown', keyStart);
    btn.focus();
    // WebView 允许自动播放的话，就直接开机
    setTimeout(() => { if (Sound.state === 'running') start(); }, 500);

    async function proceed() {
      btn.hidden = true;
      $('.boot-hint').hidden = true;
      $('#bootProgress').hidden = false;
      const bar = $('#bootBar');
      const msg = $('#bootMsg');
      Sound.chime();
      $('#bootIcon').classList.add('blink');
      bar.style.width = '30%';
      await sleep(500);
      const err = await statePromise;
      if (err) {
        $('#bootIcon').innerHTML = PX.svg('sad', 5);
        $('#bootIcon').classList.remove('blink');
        msg.textContent = `没连上后台：${err.message}`;
        bar.style.width = '100%';
        Sound.play('error');
        const retry = h('button', { class: 'btn default', type: 'button', onclick: () => location.reload() }, '再试一次');
        $('#bootProgress').append(h('div', { class: 'cmd-preview' }, h('span', { class: 'lbl', text: '在终端里启动后台：' }), cmdNode('node tools/studio-server.mjs', 'x')), h('div', {}, retry));
        return;
      }
      bar.style.width = '70%';
      msg.textContent = `找到 ${S.notes.length} 篇笔记 · ${S.pdfs.length} 份 PDF · ${S.images.length} 张照片`;
      await sleep(650);
      bar.style.width = '100%';
      msg.textContent = '准备好了';
      await sleep(400);
      render();
      document.body.classList.add('booted');
      zoomAnim($('#bootIcon'), $('#mainWin'));
      setTimeout(() => { $('#boot').hidden = true; }, 450);
      if (!tapeItems.length) tape('node tools/studio-server.mjs', '开机');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
