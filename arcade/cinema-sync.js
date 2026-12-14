/* Cinema playback sync: clock offset, local-file SyncPlay, YouTube/Bilibili links.
   Classic script, bare-VM safe. Never sends file paths or blob URLs. */
(() => {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;

  const CINEMA_ROOM = '影院';
  const HEARTBEAT_MS = 3000;

  let samples = [], clockOffsetMs = 0;
  let remote = null, lastRevision = -1;
  let lastSent = null;        // host: what was last broadcast
  let hostSite = null;        // host: { src, title, startedAt }
  let hostLive = null;        // host: { title } while sharing the screen over WebRTC
  let banner = null, dismissed = -1, autoLoaded = -1, blocked = false, controlledVideo = null, savedRate = null;
  const watched = typeof WeakSet === 'function' ? new WeakSet() : null;

  const protocol = () => root.houseNetProtocol;
  const net = () => root.houseNet;
  const isHost = () => !!(net() && net().isHost());
  const isGuest = () => !!(net() && net().isGuest());
  const serverNow = () => Date.now() + clockOffsetMs;
  const cinemaApi = () => (typeof houseCinema !== 'undefined' ? houseCinema : root.houseCinema);
  const liveOnScreen = () => !!(cinemaApi() && cinemaApi().isLiveStreaming && cinemaApi().isLiveStreaming());

  function recordPong(t0, serverTime) {
    if (!Number.isFinite(t0) || !Number.isFinite(serverTime)) return;
    samples.push({ t0, t1: Date.now(), serverTime });
    samples = samples.slice(-6);
    clockOffsetMs = protocol() ? protocol().computeClockOffset(samples) : 0;
  }

  function cinemaVideo() {
    return typeof document !== 'undefined' ? document.getElementById('cinemaVideo') : null;
  }

  // Only a file the user picked themselves counts for SyncPlay.
  function localVideo() {
    const video = cinemaVideo();
    if (!video || !(video.readyState >= 1)) return null;
    return /^(blob|file):/i.test(video.currentSrc || video.src || '') ? video : null;
  }

  function localTitle() {
    const cinema = typeof houseCinema !== 'undefined' ? houseCinema : root.houseCinema;
    let title = cinema && cinema.currentTitle ? cinema.currentTitle() : '';
    if (!title) {
      const option = document.querySelector('#cinemaPlaylist option:checked');
      title = option ? option.textContent : '';
    }
    // Base name only, no folders and no extension.
    title = String(title || '').split(/[\\/]/).pop().replace(/\.[a-z0-9]{2,5}$/i, '');
    return protocol() ? protocol().sanitizeText(title, 120) : title.trim().slice(0, 120);
  }

  // Rebuild a public video link from its id, so share/tracking parameters are dropped.
  function parseSite(raw) {
    let url;
    try { url = new URL(String(raw)); } catch { return null; }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
    const host = url.hostname.toLowerCase().replace(/^(www|m)\./, '');
    const path = url.pathname;
    if (['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'music.youtube.com'].includes(host)) {
      const id = host === 'youtu.be' ? path.slice(1).split('/')[0]
        : url.searchParams.get('v') || (path.match(/^\/(?:embed|shorts|live)\/([\w-]+)/) || [])[1];
      return /^[\w-]{6,20}$/.test(id || '') ? { kind: 'youtube', src: `https://www.youtube.com/watch?v=${id}` } : null;
    }
    if (host === 'bilibili.com' || host === 'player.bilibili.com') {
      const bv = url.searchParams.get('bvid') || (path.match(/\/video\/(BV[0-9A-Za-z]+|av\d+)/) || [])[1];
      if (!/^(BV[0-9A-Za-z]{8,14}|av\d+)$/.test(bv || '')) return null;
      const page = parseInt(url.searchParams.get('p') || url.searchParams.get('page'), 10);
      return { kind: 'bilibili', src: `https://www.bilibili.com/video/${bv}` + (page > 1 ? `?p=${page}` : '') };
    }
    if (host === 'b23.tv' && /^\/\w+\/?$/.test(path)) return { kind: 'bilibili', src: `https://b23.tv${path}` };
    return null;
  }

  function send(state) {
    const n = net();
    if (!n || !n.isHost()) return;
    n.sendCinemaState(state);
    lastSent = { ...state, at: Date.now() };
  }

  const stopped = () => ({ mode: 'none', src: '', title: '', playing: false, pos: 0, rate: 1 });

  function sitePayload() {
    return { mode: 'site', src: hostSite.src, title: hostSite.title, playing: true,
      pos: Math.max(0, (Date.now() - hostSite.startedAt) / 1000), rate: 1 };
  }

  function isInCinema() {
    const dialog = typeof document !== 'undefined' ? document.getElementById('cinemaOverlay') : null;
    if (dialog && dialog.open) return true;
    const room = typeof scene !== 'undefined' && scene ? scene
      : (typeof currentArea === 'function' ? currentArea().name : '');
    return room === CINEMA_ROOM;
  }

  function broadcastSite(url, title) {
    if (!isHost() || hostLive) return;
    const site = parseSite(url);
    if (!site) {
      broadcastStop();        // unsupported link: stop advertising the old media
      return;
    }
    const clean = protocol() ? protocol().sanitizeText(title || '', 120) : String(title || '').slice(0, 120);
    hostSite = { src: site.src, title: clean || (site.kind === 'youtube' ? 'YouTube 视频' : 'Bilibili 视频'),
      startedAt: Date.now() };
    send(sitePayload());
  }

  function broadcastStop() {
    hostSite = null;
    // Closing the local cinema screen must not end a live screen share.
    if (isHost() && !hostLive) send(stopped());
  }

  const livePayload = () => ({ mode: 'live', src: '', title: hostLive.title, playing: true, pos: 0, rate: 1 });

  function broadcastLive(title) {
    if (!isHost()) return;
    const clean = protocol() ? protocol().sanitizeText(title || '', 120) : String(title || '').slice(0, 120);
    hostLive = { title: clean || '房主的屏幕' };
    hostSite = null;
    send(livePayload());
  }

  function broadcastLiveStop() {
    if (!hostLive) return;
    hostLive = null;
    if (isHost()) send(stopped());
  }

  function watch(video) {
    if (!watched || watched.has(video)) return;
    watched.add(video);
    for (const type of ['play', 'pause', 'seeked', 'ratechange', 'emptied', 'loadedmetadata']) {
      const force = type === 'play' || type === 'pause' || type === 'seeked';
      video.addEventListener(type, () => { if (isHost() || isGuest()) tick(force); });
    }
  }

  function hostTick(force = false) {
    if (hostLive) {
      if (force || !lastSent || lastSent.mode !== 'live' || lastSent.title !== hostLive.title) send(livePayload());
      return;
    }
    if (!isInCinema()) return;
    const video = localVideo();
    if (video) {
      hostSite = null;
      const state = { mode: 'file', src: '', title: localTitle(), playing: !video.paused && !video.ended,
        pos: Math.max(0, video.currentTime || 0),
        rate: Math.max(0.5, Math.min(2, video.playbackRate || 1)) };
      let changed = force || !lastSent || lastSent.mode !== 'file' || lastSent.title !== state.title
        || lastSent.playing !== state.playing || lastSent.rate !== state.rate;
      if (!changed) {
        const elapsed = (Date.now() - lastSent.at) / 1000;
        const expected = lastSent.pos + (lastSent.playing ? elapsed * lastSent.rate : 0);
        changed = Math.abs(state.pos - expected) > 1 || elapsed * 1000 >= HEARTBEAT_MS;
      }
      if (changed) send(state);
    } else if (hostSite) {
      if (force || !lastSent || lastSent.mode !== 'site' || lastSent.src !== hostSite.src) send(sitePayload());
    } else if (lastSent && lastSent.mode !== 'none') {
      send(stopped());
    }
  }

  function releaseRate() {
    if (controlledVideo && savedRate !== null) {
      try { controlledVideo.playbackRate = savedRate; } catch {}
    }
    controlledVideo = null;
    savedRate = null;
  }

  function takeControl(video) {
    if (controlledVideo && controlledVideo !== video) releaseRate();
    if (controlledVideo !== video) {
      controlledVideo = video;
      savedRate = Number.isFinite(video.playbackRate) ? video.playbackRate : 1;
    }
  }

  function correctDrift() {
    // Live screen share has no timeline: never seek or nudge the rate.
    if (!isInCinema() || (remote && remote.mode === 'live') || liveOnScreen()) { releaseRate(); return; }
    const video = localVideo();
    if (!video || !remote || remote.mode !== 'file' || !protocol() || video.seeking) {
      if (!video && controlledVideo) releaseRate();
      return;
    }
    takeControl(video);
    let target = protocol().projectPlaybackPos(remote, serverNow());
    const hasDuration = Number.isFinite(video.duration) && video.duration > 0;
    const ended = hasDuration && target >= video.duration - 0.2;
    if (hasDuration) target = Math.min(target, video.duration);
    const rate = remote.rate || 1;
    const drift = target - video.currentTime;

    if (!remote.playing) {
      if (!video.paused) video.pause();
      if (Math.abs(drift) > 0.3) video.currentTime = target;
      video.playbackRate = rate;
      return;
    }
    if (ended) {
      if (Math.abs(video.duration - video.currentTime) > 0.3) video.currentTime = video.duration;
      if (!video.paused) video.pause();
      video.playbackRate = savedRate ?? 1;
      return;
    }
    if (video.paused) {
      const result = video.play();
      if (result && result.then) {
        result.then(() => { blocked = false; }, () => { blocked = true; renderBanner(); });
      }
    }
    if (Math.abs(drift) > 1.5) {
      video.currentTime = target;
      video.playbackRate = rate;
    } else if (Math.abs(drift) > 0.3) {
      video.playbackRate = rate * (drift > 0 ? 1.05 : 0.95);
    } else {
      video.playbackRate = rate;
    }
  }

  function openSite() {
    if (!remote || remote.mode !== 'site') return;
    const site = parseSite(remote.src);
    if (!site) return;
    const start = Math.floor(protocol() ? protocol().projectPlaybackPos(remote, serverNow()) : 0);
    const cinema = typeof houseCinema !== 'undefined' ? houseCinema : root.houseCinema;
    if (cinema && cinema.openRemoteSite) {
      cinema.openRemoteSite(site.src, start);
      return;
    }
    const url = new URL(site.src);
    if (start > 0) url.searchParams.set('t', String(start));
    if (typeof document !== 'undefined' && document.createElement) {
      const a = document.createElement('a');
      a.href = url.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    }
  }

  function createBanner() {
    const box = document.createElement('div');
    box.id = 'mpCinemaBanner';
    box.setAttribute('role', 'status');
    const text = document.createElement('span');
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = '打开同步观看';
    open.addEventListener('click', () => { open.blur(); openSite(); });
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', '关闭提示');
    close.addEventListener('click', () => {
      dismissed = lastRevisionKey();
      box.hidden = true;
    });
    const unmute = document.createElement('button');
    unmute.type = 'button';
    unmute.textContent = '🔊 打开声音';
    unmute.addEventListener('click', () => {
      unmute.blur();
      const video = cinemaVideo();
      if (video) {
        video.muted = false;
        const p = video.play && video.play();
        if (p && p.catch) p.catch(() => {});
      }
      const web = typeof houseWebRoom !== 'undefined' ? houseWebRoom : root.houseWebRoom;
      if (web && web.unmuteLive) web.unmuteLive();
      renderBanner();
    });
    box.append(text, open, unmute, close);
    return { box, text, open, unmute };
  }

  // Heartbeats bump the revision; a dismissal lasts until the film changes.
  function lastRevisionKey() {
    return remote ? `${remote.mode}|${remote.src}|${remote.title}` : '';
  }

  function renderBanner() {
    if (typeof document === 'undefined' || !document.body) return;
    const dialog = document.getElementById('cinemaOverlay');
    const inDialog = !!(dialog && dialog.open);
    const room = typeof scene !== 'undefined' ? scene : '';
    const web = typeof houseWebRoom !== 'undefined' ? houseWebRoom : root.houseWebRoom;
    const webLive = !!(web && web.isLiveStreaming && web.isLiveStreaming());
    const inLiveRoom = inDialog || room === CINEMA_ROOM || (remote && remote.mode === 'live' && room === '网络房');
    const show = !!remote && remote.mode !== 'none' && isGuest() && dismissed !== lastRevisionKey() && inLiveRoom;
    if (!show) {
      if (banner) banner.box.hidden = true;
      return;
    }
    if (!banner) banner = createBanner();
    // A modal dialog covers the page, so the banner has to live inside it.
    const parent = inDialog ? dialog : document.body;
    if (banner.box.parentNode !== parent) parent.appendChild(banner.box);
    const title = remote.title || '未命名影片';
    const anyLiveOnScreen = liveOnScreen() || webLive;
    let message;
    if (remote.mode === 'live') message = anyLiveOnScreen ? `房主正在实时投屏《${title}》`
      : `房主正在实时投屏《${title}》· 正在接收画面…`;
    else if (remote.mode === 'site') message = `房主正在播放《${title}》`;
    else if (blocked) message = `房主正在放映《${title}》— 浏览器拦截了自动播放，请点一下播放键`;
    else if (localVideo()) message = `正在与房主同步《${title}》`;
    else message = `房主正在放映本地片《${title}》— 拖入或选择同一影片自动同步`;
    if (banner.text.textContent !== message) banner.text.textContent = message;
    banner.open.hidden = remote.mode !== 'site';
    const video = cinemaVideo();
    const isMuted = (liveOnScreen() && video && video.muted) || (webLive && web && web.isLiveMuted && web.isLiveMuted());
    banner.unmute.hidden = !(remote.mode === 'live' && anyLiveOnScreen && isMuted);
    banner.box.hidden = false;
  }

  function autoLoadSite() {
    // Only auto-load onto the native 3D wall screen; plain browsers let the guest click the banner.
    if (!root.houseDesktop?.native) return;
    const cinema = typeof houseCinema !== 'undefined' ? houseCinema : root.houseCinema;
    const room = typeof scene !== 'undefined' ? scene : '';
    if (!remote || remote.mode !== 'site' || room !== CINEMA_ROOM || !samples.length) return;
    if (!cinema || !cinema.openRemoteSite || autoLoaded === remote.src) return;
    autoLoaded = remote.src;
    openSite();
  }

  function onSync(state, options) {
    if (!state || !['none', 'file', 'site', 'live'].includes(state.mode)) return;
    const revision = Number.isFinite(state.revision) ? state.revision : 0;
    if (revision <= lastRevision) return;
    lastRevision = revision;
    if (options && options.isHost) return;
    remote = {
      mode: state.mode,
      src: typeof state.src === 'string' ? state.src : '',
      title: protocol() ? protocol().sanitizeText(state.title || '', 120) : String(state.title || '').slice(0, 120),
      playing: !!state.playing,
      pos: Number.isFinite(state.pos) ? state.pos : 0,
      rate: Number.isFinite(state.rate) ? Math.max(0.5, Math.min(2, state.rate)) : 1,
      serverTime: Number.isFinite(state.serverTime) ? state.serverTime : serverNow(),
    };
    if (remote.mode !== 'site') autoLoaded = -1;
    if (remote.mode !== 'file') { releaseRate(); blocked = false; }
    tick();
  }

  function tick(force = false) {
    if (typeof document === 'undefined') return;
    const video = cinemaVideo();
    if (video) watch(video);
    if (isHost()) hostTick(force);
    else if (isGuest()) {
      correctDrift();
      autoLoadSite();
    }
    renderBanner();
  }

  function reset() {
    releaseRate();
    samples = [];
    clockOffsetMs = 0;
    remote = null;
    hostSite = null;
    hostLive = null;
    lastRevision = -1;
    lastSent = null;
    dismissed = -1;
    autoLoaded = -1;
    blocked = false;
    if (banner) banner.box.remove();
    banner = null;
  }

  root.houseCinemaSync = Object.freeze({
    reset, recordPong, serverNow, onSync, tick, broadcastSite, broadcastStop, broadcastLive, broadcastLiveStop,
    isLive: () => !!(remote && remote.mode === 'live'),
    liveTitle: () => (remote && remote.mode === 'live' ? remote.title : ''),
  });
})();
