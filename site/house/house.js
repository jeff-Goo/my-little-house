'use strict';

(() => {
  const byId = id => document.getElementById(id);
  const announce = text => { byId('announce').textContent = text; };

  /* 请求超时后自动放弃，避免状态一直停在「正在检测」 */
  async function request(url, method) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      return await fetch(url, {
        method,
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- 联机服务状态 ---------- */

  async function checkRelay() {
    let online = false;
    try {
      const response = await request('/healthz', 'GET');
      online = response.ok && (await response.json()).ok === true;
    } catch {
      online = false;
    }
    byId('relay').dataset.state = online ? 'online' : 'offline';
    byId('relay-text').textContent = online ? '联机服务在线' : '离线预览';
  }

  /* ---------- 安装包是否已上传 ---------- */

  async function checkInstaller() {
    const link = document.querySelector('[data-dmg]');
    let ready = false;
    try {
      ready = (await request(link.getAttribute('href'), 'HEAD')).status === 200;
    } catch {
      ready = false;
    }
    if (ready) return;
    for (const note of document.querySelectorAll('[data-dmg-note]')) {
      note.textContent = '（安装包待上传至服务器，可先直接体验网页版）';
    }
  }

  /* ---------- 复制按钮 ---------- */

  function selectText(node) {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  async function copyFrom(node) {
    try {
      await navigator.clipboard.writeText(node.textContent);
      return true;
    } catch {
      /* 非 HTTPS 页面没有 Clipboard API，退回到选中文字再复制 */
      selectText(node);
      const copied = document.execCommand('copy');
      if (copied) window.getSelection().removeAllRanges();
      return copied;
    }
  }

  function setupCopy(button) {
    const label = button.textContent;
    let timer = 0;
    button.addEventListener('click', async () => {
      const copied = await copyFrom(byId(button.dataset.copy));
      button.textContent = copied ? '已复制' : '请按 ⌘C';
      button.classList.toggle('is-done', copied);
      announce(copied ? '已复制' : '内容已选中，请按 Command 加 C 复制');
      clearTimeout(timer);
      timer = setTimeout(() => {
        button.textContent = label;
        button.classList.remove('is-done');
        announce('');
      }, 2200);
    });
  }

  /* ---------- 截图灯箱（Esc 与焦点归还由原生 dialog 处理） ---------- */

  function setupLightbox() {
    const dialog = byId('lightbox');
    const image = byId('lightbox-img');
    if (typeof dialog.showModal !== 'function') return;

    for (const link of document.querySelectorAll('[data-lightbox]')) {
      link.addEventListener('click', event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        const thumb = link.querySelector('img');
        image.width = thumb.naturalWidth || 1280;
        image.height = thumb.naturalHeight || 850;
        image.alt = thumb.alt;
        image.src = link.getAttribute('href');
        byId('lightbox-caption').textContent = link.dataset.caption;
        dialog.showModal();
      });
    }

    byId('lightbox-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
      if (event.target === dialog) dialog.close();
    });
  }

  document.querySelectorAll('[data-copy]').forEach(setupCopy);
  setupLightbox();
  checkRelay();
  checkInstaller();
})();
