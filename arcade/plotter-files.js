/* 绘图仪指令文件：用户主动保存/打开 .txt，仅本地处理，不执行指令。 */
function plotterFiles(parent, editor, compile, getTab) {
  'use strict';
  var MAX_BYTES = 16003, MAX_CHARS = 4000, busy = false, ticket = 0, offer = null;
  var BAD_CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;

  var saveBtn = element('button', '保存指令', parent, saveText);
  var openBtn = element('button', '打开指令', parent, function () {
    if (busy) return;
    input.value = '';
    input.click();
  });
  var input = element('input', '', parent);
  // 读取到有错误或只有注释的文件时，才显示此按钮；必须由用户点击。
  var draftBtn = element('button', '作为草稿打开', parent, openDraft);
  var status = element('p', '', parent);
  saveBtn.type = openBtn.type = draftBtn.type = 'button';
  saveBtn.title = '把当前编辑框内容保存为 .txt 文本文件';
  openBtn.title = '从 .txt 文本文件打开指令';
  draftBtn.title = '把刚读取的文件放入编辑框继续修改，不会运行';
  input.type = 'file';
  input.accept = '.txt,text/plain';
  input.hidden = true;
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.style.width = '100%';
  setOffer(null);

  // hint：状态里是「第 N 行需要修改」这类针对旧内容的提示，内容一变就会过时。
  var hint = false;
  function say(msg) { status.textContent = msg; hint = false; }

  function setOffer(next) {
    offer = next;
    draftBtn.hidden = !next;
    draftBtn.style.gridColumn = '1 / -1';
    draftBtn.style.display = next ? '' : 'none';
    draftBtn.disabled = !next;
  }

  // 过期提议与过期行号提示：编辑、切换示例、关闭对话框后一律清除。
  function invalidate() {
    if (!offer && !hint) return;
    setOffer(null);
    say('');
  }
  editor.addEventListener('input', invalidate);
  parent.closest('.plotter').addEventListener('click', function (e) {
    if (e.target.closest('.plotter-tabs button, .plotter-foot button')) invalidate();
  }, true);
  desk.addEventListener('close', invalidate, { once: true });

  function offerDraft(msg, text, tab, before, unchanged) {
    if (!unchanged()) return say(msg); // 读取期间状态已变化：只报告，不提议
    setOffer({ text: text, tab: tab, before: before, unchanged: unchanged });
    say(msg + ' 可作为草稿修改，不会自动运行。');
  }

  function refuse(msg) {
    setOffer(null);
    openBtn.focus();
    say(msg);
  }

  function openDraft() {
    var o = offer;
    if (!o || busy) return;
    if (getTab() !== o.tab || !o.unchanged()) return refuse('草稿已变化，未替换。');
    if (o.before.length > 0 && o.before !== o.text &&
        !confirm('用打开的指令替换当前草稿吗？当前修改将丢失。')) return refuse('已取消，草稿未改变。');
    if (offer !== o || getTab() !== o.tab || !o.unchanged()) return refuse('草稿已变化，未替换。');
    setOffer(null);
    editor.value = o.text;
    editor.dispatchEvent(new Event('input', { bubbles: true })); // 仅触发现有校验与草稿保存，不运行
    editor.focus();
    var at = where(o.text);
    say('已作为草稿打开（' + o.text.length + ' 字符），未运行。' + at);
    hint = !!at;
  }

  // 草稿里有错误时，指向编辑区已有的「定位到第 N 行」按钮。
  function where(text) {
    try { compile(text); } catch (e) {
      if (e && e.line > 0) return '第 ' + e.line + ' 行需要修改，可点击「定位到第 ' + e.line + ' 行」。';
    }
    return '';
  }

  function tooBig(n) { return '文件过大（' + n + ' 字节），最多 ' + MAX_BYTES + ' 字节。'; }

  // 解码失败时给出可操作的提示；带 UTF-16 字节顺序标记的文件单独说明。
  function notUtf8(buf) {
    var b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
    var wide = b.length === 2 && ((b[0] === 0xFF && b[1] === 0xFE) || (b[0] === 0xFE && b[1] === 0xFF));
    return (wide ? '文件是 UTF-16 编码，' : '文件不是有效的 UTF-8 文本，') +
      '请用记事本等编辑器「另存为」UTF-8 编码后再打开。';
  }

  function badCtrlLine(text) {
    return text.slice(0, text.search(BAD_CTRL)).split(/\r\n|\r|\n/).length;
  }

  function saveText() {
    var url = '';
    try {
      // 原样保存当前草稿，即使含语法错误也不校验。
      url = URL.createObjectURL(new Blob([editor.value], { type: 'text/plain;charset=utf-8' }));
      var a = document.createElement('a');
      a.href = url;
      a.download = '绘图指令-' + (Number(getTab()) + 1) + '.txt';
      a.click();
      say('已请求浏览器保存文件，是否保存成功请以浏览器提示为准。');
    } catch (e) {
      say('无法生成文件，请稍后再试。');
    } finally {
      if (url) setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }
  }

  input.addEventListener('change', function () {
    var file = input.files && input.files[0];
    input.value = '';
    if (!file || busy) return; // 取消选择：保持一切不变
    setOffer(null); // 新的选择使旧提议失效
    if (!/\.txt$/i.test(file.name)) return say('只能打开 .txt 文本文件。');
    if (file.size > MAX_BYTES) return say(tooBig(file.size));
    var tab = getTab(), before = editor.value, mine = ++ticket;
    var unchanged = function () {
      return getTab() === tab && editor.value === before &&
        desk.open && desk.contains(editor);
    };
    busy = true;
    openBtn.disabled = true;
    say('正在读取……');
    Promise.resolve().then(() => file.arrayBuffer()).then(function (buf) {
      if (mine !== ticket) return;
      if (buf.byteLength > MAX_BYTES) return say(tooBig(buf.byteLength));
      var text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
      catch (e) { return say(notUtf8(buf)); }
      if (BAD_CTRL.test(text)) return say('文件第 ' + badCtrlLine(text) + ' 行含有不允许的控制字符，请删除后再打开。');
      text = text.replace(/\r\n?/g, '\n');
      if (text.length > MAX_CHARS) return say('指令过长（' + text.length + ' 个字符），最多 ' + MAX_CHARS + ' 个字符，请删减后再打开。');
      if (!text.trim()) return say('文件中没有指令。');
      var msg = '';
      try { if (!compile(text).length) msg = '文件中没有可运行的指令。'; }
      catch (e) { msg = '无法打开：' + (e && e.message || '指令有误'); }
      if (msg) return offerDraft(msg, text, tab, before, unchanged);
      if (!unchanged()) return say('读取期间示例、对话框或草稿已变化，未替换。');
      if (before.length > 0 && before !== text &&
          !confirm('用打开的指令替换当前草稿吗？当前修改将丢失。')) return say('已取消，草稿未改变。');
      if (!unchanged()) return say('草稿已变化，未替换。');
      editor.value = text;
      editor.dispatchEvent(new Event('input', { bubbles: true })); // 仅触发现有校验，不运行
      editor.focus();
      say('已打开指令文件（' + text.length + ' 字符）。');
    }).catch(function () {
      if (mine === ticket) say('读取文件失败。');
    }).finally(function () {
      if (mine === ticket) { busy = false; openBtn.disabled = false; }
    });
  });
}
