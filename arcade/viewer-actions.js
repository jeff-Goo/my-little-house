/* Viewer action bar: compact Chinese controls plus swipe on #big.
   Classic script. The host calls viewerActions.refresh() after every
   open, change, or close. This file does not write data. */
const viewerActions = (() => {
  'use strict';

  const SWIPE = 48;   // px of horizontal travel needed to change photo
  const SLOP = 10;    // px of travel after which a click is no longer a tap
  const SPEC = [
    ['prev', '上一张', '上一张照片'],
    ['next', '下一张', '下一张照片'],
    ['play', '放映', '开始放映'],
    ['star', '☆ 挂上墙', '挂上墙'],
    ['note', '写说明', '为这张照片写说明'],
    ['close', '关闭', '关闭查看器']
  ];

  let bar = null;
  let count = null;
  let drag = null;
  let swallowClick = false;
  let swallowTimer = 0;
  const buttons = {};

  const storyOpen = () => typeof storyText !== 'undefined' && !!storyText && !storyText.hidden;
  const album = () => (typeof albums !== 'undefined' && albums && albums[place]) || null;
  const photos = () => (album() && album().photos) || [];
  const current = () => (shown >= 0 ? photos()[shown] || null : null);
  // A guest looking at the host's albums: no ★ and no words, ever.
  const readOnly = () => typeof window !== 'undefined' && !!(window.houseGalleryRemote && window.houseGalleryRemote());
  const fileName = (item) => {
    const raw = item ? item.name || item.file || item.title || '' : '';
    return String(raw).split(/[\\/]/).pop();
  };

  function stopBubble(event) { event.stopPropagation(); }

  // Clicks inside video controls, the story, or the caption words must not close the viewer.
  function guard(el) {
    if (!el || el.dataset.viewerGuard) return;
    el.dataset.viewerGuard = '1';
    el.addEventListener('click', stopBubble);
  }

  function go(step) {
    if (switching || shown < 0 || photos().length < 2) return;
    if(sliding) stopSlides();
    show(shown + step); // host wraps around
  }

  const ACTIONS = {
    prev: () => go(-1),
    next: () => go(1),
    play: () => { if (shown >= 0) { if (sliding) stopSlides(); else startSlides(shown); } },
    // Explicit single activation only; ignore the second click of a double-click.
    star: (event) => { if (!readOnly() && event.detail < 2 && current()) toggleWall(shown); },
    note: () => { if (!readOnly() && current()) writeCaption(shown); },
    close: () => hide()
  };

  function onBarClick(event) {
    event.stopPropagation(); // never let toolbar clicks reach the background hide()
    const button = event.target.closest('button[data-action]');
    if (switching || shown<0 || !button || button.disabled || !bar.contains(button)) return;
    ACTIONS[button.dataset.action](event);
  }

  function onPointerDown(event) {
    swallowClick = false;
    drag = null;
    if (event.target.id !== 'big' || !event.isPrimary || event.button !== 0) return;
    if (storyOpen() || switching) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function onPointerUp(event) {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag = null;
    if (Math.abs(dx) > SLOP || Math.abs(dy) > SLOP) {
      swallowClick = true; // a drag is not a tap: do not hide on the click that follows
      clearTimeout(swallowTimer);
      swallowTimer = setTimeout(() => { swallowClick = false; }, 400);
    }
    if (Math.abs(dx) >= SWIPE && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  }

  function onPointerCancel(event) {
    if (drag && event.pointerId === drag.id) drag = null;
  }

  function onClickCapture(event) {
    if (!swallowClick || event.detail === 0) return; // keyboard clicks pass through
    swallowClick = false;
    event.stopImmediatePropagation();
    event.preventDefault();
  }

  function onDragStart(event) {
    if (event.target.id === 'big') event.preventDefault();
  }

  function init() {
    count = element('div', '', viewer);
    count.className = 'viewer-count';
    bar = element('div', '', viewer);
    bar.className = 'viewer-actions';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', '照片操作');
    for (const [key, text, label] of SPEC) {
      const button = element('button', text, bar);
      button.type = 'button';
      button.className = 'viewer-' + key;
      button.dataset.action = key;
      button.setAttribute('aria-label', label);
      buttons[key] = button;
    }
    bar.addEventListener('click', onBarClick);
    viewer.addEventListener('click', onClickCapture, true);
    viewer.addEventListener('pointerdown', onPointerDown);
    viewer.addEventListener('pointerup', onPointerUp);
    viewer.addEventListener('pointercancel', onPointerCancel);
    viewer.addEventListener('dragstart', onDragStart);
  }

  function refresh() {
    if (typeof viewer === 'undefined' || !viewer) return;
    if (!bar) init();
    if (!viewer.contains(bar)) viewer.append(count, bar);

    const closed = viewer.hidden || shown < 0;
    bar.hidden = closed;
    count.hidden = closed;
    if (closed) { drag = null; swallowClick = false; count.textContent=''; count.title=''; return; }

    ['#story', '#words', '#clip'].forEach((sel) => guard(viewer.querySelector(sel)));
    const big = viewer.querySelector('#big');
    if (big) big.draggable = false;

    const story = storyOpen();
    const memOnly = typeof window !== 'undefined' && !!window.houseGallerySync?.inMemoryView?.();
    const list = memOnly ? [] : photos();
    const item = story ? null : (memOnly ? window.houseGallerySync.memoryPhoto() : current());
    const many = !memOnly && list.length > 1;
    ['prev', 'next', 'play', 'star', 'note'].forEach((key) => { buttons[key].hidden = story || !item || (memOnly && key !== 'close'); });
    const locked = readOnly();
    for (const key of ['star', 'note']) {
      buttons[key].disabled = locked;
      if (locked) buttons[key].hidden = true;
    }

    buttons.prev.disabled = !many;
    buttons.next.disabled = !many;
    buttons.play.disabled = !many && !sliding;
    buttons.play.textContent = sliding ? '停止' : '放映';
    buttons.play.setAttribute('aria-label', sliding ? '停止放映' : '开始放映');
    buttons.play.setAttribute('aria-pressed', String(!!sliding));

    const hung = item && !memOnly ? !!onWall(album(), item) : false;
    buttons.star.textContent = hung ? '★ 取下' : '☆ 挂上墙';
    buttons.star.setAttribute('aria-label', hung ? '从墙上取下' : '挂上墙');
    buttons.star.setAttribute('aria-pressed', String(hung));

    const name = fileName(item);
    count.hidden = story || !item;
    count.textContent = item ? (memOnly ? (name || '回忆照片') : `${shown + 1}/${list.length}${name ? ' · ' + name : ''}`) : '';
    count.title = name;
  }

  return { refresh };
})();
