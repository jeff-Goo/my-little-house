/* Cinema playback sync: clock offset, local-file SyncPlay, YouTube/Bilibili links.
   Classic script, bare-VM safe. Never sends file paths or blob URLs. */
(() => {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;

  const CINEMA_ROOM = '影院';
  const HEARTBEAT_MS = 3000;
  const SITE_DRIFT_S = 1.5;      // host: resend a site state when the real position jumps this far
  const EMBED_SEEK_S = 2.5;      // guest: seek the YouTube embed when it is this far off

  let samples = [], clockOffsetMs = 0;
  let remote = null, lastRevision = -1;
  let lastSent = null;        // host: what was last broadcast
  let hostSite = null;        // host: { src, kind, title, startedAt, media: { t, paused, rate, at } | null }
  let follow = null;          // guest: { src, kind, playing, rate, cmdAt, seekAt, loadStart, loadAt }
  let hostLive = null;        // host: { title } while sharing the screen over WebRTC
  let liveSentAt = 0;         // when we last claimed the screen with a live picture, until the relay echoes it
  let controllerId = '';      // who last worked the remote; empty: the host
  let actionUntil = 0, appliedAt = 0, matched = false, note = '', noteUntil = 0;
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
    // Douyin / Vimeo: HTTPS only, exact hosts, strict numeric ids, rebuilt into one canonical link.
    if (url.protocol !== 'https:' || (url.port && url.port !== '443')) return null;
    const exact = url.hostname.toLowerCase();
    if (['douyin.com', 'www.douyin.com', 'iesdouyin.com', 'www.iesdouyin.com', 'open.douyin.com'].includes(exact)) {
      let id = '';
      if (exact === 'open.douyin.com') id = path === '/player/video' ? url.searchParams.get('vid') : '';
      else if (exact.endsWith('iesdouyin.com')) id = (path.match(/^\/share\/video\/(\d+)\/?$/) || [])[1];
      else id = (path.match(/^\/video\/(\d+)\/?$/) || [])[1] || url.searchParams.get('modal_id');
      return /^\d{15,22}$/.test(id || '') ? { kind: 'douyin', src: `https://www.douyin.com/video/${id}` } : null;
    }
    if (['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'].includes(exact)) {
      const id = (path.match(exact === 'player.vimeo.com' ? /^\/video\/(\d+)\/?$/ : /^\/(\d+)\/?$/) || [])[1];
      return /^\d{5,15}$/.test(id || '') ? { kind: 'vimeo', src: `https://vimeo.com/${id}` } : null;
    }
    return null;
  }

  const SITE_NAMES = { youtube: 'YouTube 视频', bilibili: 'Bilibili 视频', douyin: '抖音视频', vimeo: 'Vimeo 视频' };
  // Sites that guests can play directly in full quality: YouTube, canonical Bilibili BV, and Vimeo.
  // A single Douyin clip too. Short b23.tv links wait for redirect resolution.
  const DIRECT_KINDS = ['youtube', 'bilibili', 'vimeo', 'douyin'];
  function isDirectEligible(url) {
    const site = parseSite(url);
    if (!site || !DIRECT_KINDS.includes(site.kind)) return false;
    if (site.kind === 'bilibili' && !/bilibili\.com\/video\/BV/i.test(site.src)) return false;
    return true;
  }
  // Host: Shared TV owns (or is about to own) the screen, so URL sync must stay quiet.
  const tvHandling = () => {
    const n = net();
    try { return !!(n && typeof n.isTvHandlingSite === 'function' && n.isTvHandlingSite()); } catch { return false; }
  };
  // Browser embeds that cannot be paused or seeked from the house page: guests get a manual action.
  const MANUAL_SYNC_KINDS = ['bilibili', 'douyin'];

  const selfId = () => net()?.selfId?.() || '';
  const iControl = () => (controllerId ? controllerId === selfId() : isHost());
  const canControl = () => isHost() || !!net()?.canControlCinema?.();

  function send(state) {
    const n = net();
    if (!n || !canControl()) return false;
    const ok = n.sendCinemaState(state);
    if (ok === false) return false;
    lastSent = { ...state, at: Date.now() };
    controllerId = selfId();
    return true;
  }

  // A key press on the screen: what the player reports next is this player's own doing.
  // A local film has no player reports, so the press itself takes the remote; the next tick sends the result.
  function onLocalAction() {
    actionUntil = Date.now() + 4000;
    const film = !(cinemaApi() && cinemaApi().isSiteOnWall && cinemaApi().isSiteOnWall()) && !!localVideo();
    if (!iControl() && canControl() && film && (isHost() || (remote && remote.mode === 'file'))) {
      controllerId = selfId();
      lastSent = null;
    }
  }

  // A report from a player that is following someone else. Loading, buffering and blocked autoplay also differ
  // from what was asked, so only a key press, or a change on a docked screen that had caught up, takes over.
  function followerReport(url, title, media, opened) {
    const site = parseSite(url), m = cleanMedia(media);
    if (!site || !canControl() || !remote || remote.mode !== 'site') return false;
    const now = Date.now(), acted = now < actionUntil, other = site.src !== remoteSrc();
    const differs = other || (!!m && (m.paused === remote.playing || Math.abs(m.t - remoteTarget()) > EMBED_SEEK_S));
    if (!differs) { matched = true; return false; }
    const docked = !!cinemaApi()?.isWallDocked?.();
    if (now - appliedAt < 3000 && !acted) return false;
    if (!acted && !(matched && docked)) return false;
    if (other && !acted && !opened && !docked) return false;
    hostSite = { src: site.src, kind: site.kind,
      title: (protocol() ? protocol().sanitizeText(title || '', 120) : String(title || '').slice(0, 120)) || SITE_NAMES[site.kind],
      startedAt: now - (m ? m.t * 1000 : 0), media: m };
    if (!send(sitePayload())) return false;
    remote = { ...sitePayload(), serverTime: serverNow() };
    follow = null;
    autoLoaded = site.src;
    return true;
  }

  const stopped = () => ({ mode: 'none', src: '', title: '', playing: false, pos: 0, rate: 1 });

  function cleanMedia(media) {
    if (!media || typeof media !== 'object') return null;
    const t = Number(media.t), rate = Number(media.rate);
    if (!Number.isFinite(t) || t < 0 || typeof media.paused !== 'boolean') return null;
    return { t, paused: media.paused, rate: Number.isFinite(rate) ? Math.max(0.5, Math.min(2, rate)) : 1, at: Date.now() };
  }

  // Real player position when the page reported one; otherwise time since the link was opened.
  function sitePayload() {
    const m = hostSite.media;
    if (m) {
      const pos = m.t + (m.paused ? 0 : (Date.now() - m.at) / 1000 * m.rate);
      return { mode: 'site', src: hostSite.src, title: hostSite.title, playing: !m.paused,
        pos: Math.max(0, pos), rate: m.rate };
    }
    return { mode: 'site', src: hostSite.src, title: hostSite.title, playing: true,
      pos: Math.max(0, (Date.now() - hostSite.startedAt) / 1000), rate: 1 };
  }

  function siteChanged(state) {
    if (!lastSent || lastSent.mode !== 'site' || lastSent.src !== state.src || lastSent.title !== state.title
      || lastSent.playing !== state.playing || lastSent.rate !== state.rate) return true;
    const elapsed = (Date.now() - lastSent.at) / 1000;
    const expected = lastSent.pos + (lastSent.playing ? elapsed * lastSent.rate : 0);
    return Math.abs(state.pos - expected) > SITE_DRIFT_S || elapsed * 1000 >= HEARTBEAT_MS;
  }

  function isInCinema() {
    const dialog = typeof document !== 'undefined' ? document.getElementById('cinemaOverlay') : null;
    if (dialog && dialog.open) return true;
    const room = typeof scene !== 'undefined' && scene ? scene
      : (typeof currentArea === 'function' ? currentArea().name : '');
    return room === CINEMA_ROOM;
  }

  function publishSite(url, title, media, opened) {
    let takeover = false;
    if (!iControl()) {
      // Opening something new while no page is being followed takes the remote: the host always, and a guest
      // who has it (the first film of the evening may be a guest's, and so may the one after a live picture).
      if (!canControl() || Date.now() >= actionUntil || (remote && remote.mode === 'site')) {
        followerReport(url, title, media, opened);
        return;
      }
      takeover = true;
    }
    // While Shared TV is streaming live, never cache URL-sync state (prevents leaking an old URL on stop).
    const r = root.houseRtc;
    const tvLive = !!(hostLive && r && r.state && r.state().shareKind === 'tv');
    // Also quiet while Shared TV is starting up: no Douyin / Bilibili banner flash before the live picture.
    if (tvLive || tvHandling()) { hostSite = null; return; }
    const site = parseSite(url);
    if (!site) {
      // Unsupported page (e.g. a site home): clear stale site state, and stop advertising if not live.
      if (hostLive) { hostSite = null; return; }
      if (takeover && !isHost()) return;
      if (opened || hostSite) broadcastStop();
      return;
    }
    const clean = protocol() ? protocol().sanitizeText(title || '', 120) : String(title || '').slice(0, 120);
    const m = cleanMedia(media);
    if (!hostSite || hostSite.src !== site.src) {
      hostSite = { src: site.src, kind: site.kind,
        title: clean || SITE_NAMES[site.kind] || '在线视频',
        startedAt: Date.now() - (m ? m.t * 1000 : 0), media: m };
    } else {
      if (clean) hostSite.title = clean;
      if (m) hostSite.media = m;
    }
    // If a local-film live share is still tearing down, hostSite is preserved and broadcastLiveStop()
    // will emit sitePayload() immediately instead of dropping the new online video.
    if (hostLive) return;
    const state = sitePayload();
    if (takeover || siteChanged(state)) send(takeover && remote && remote.mode === 'live' ? { ...state, takeover: true } : state);
  }

  // A new link was opened (or the wall page navigated to another video).
  function broadcastSite(url, title, media) { publishSite(url, title, media, true); }
  // Playback report for the current page: { t, paused, rate } from the real <video>.
  function updateSiteMedia(url, title, media) { publishSite(url, title, media, false); }

  function broadcastStop() {
    hostSite = null;
    // Closing the local cinema screen must not end a live screen share.
    if (isHost() && !hostLive) send(stopped());
  }

  const livePayload = () => ({ mode: 'live', src: '', title: hostLive.title, playing: true, pos: 0, rate: 1 });

  // The host, or a guest with the remote: this player's picture is now the one on everybody's screen.
  function broadcastLive(title) {
    if (!canControl()) return false;
    const clean = protocol() ? protocol().sanitizeText(title || '', 120) : String(title || '').slice(0, 120);
    hostLive = { title: clean || (isHost() ? '房主的屏幕' : '朋友的屏幕') };
    hostSite = null;
    if (!send(livePayload())) return false;
    liveSentAt = Date.now();
    return true;
  }

  // Same live stream, new title (the host clicked into another video on the Shared TV).
  function updateLiveTitle(title) {
    if (!hostLive || !canControl()) return false;
    const clean = protocol() ? protocol().sanitizeText(title || '', 120) : String(title || '').slice(0, 120);
    const next = clean || hostLive.title;
    if (next === hostLive.title) return false;
    hostLive.title = next;
    send(livePayload());
    return true;
  }

  // LIVE -> DIRECT hand-off: replace the live state with the site state in ONE message, so guests go
  // straight from the WebRTC picture to their own full-quality player with no 'none' gap in between.
  function liveToSite(url, title, media) {
    if (!canControl()) return false;
    const site = parseSite(url);
    if (!site) return false;
    const clean = protocol() ? protocol().sanitizeText(title || '', 120) : String(title || '').slice(0, 120);
    const m = cleanMedia(media);
    const prevLive = hostLive, prevSite = hostSite;
    hostLive = null;
    hostSite = { src: site.src, kind: site.kind,
      title: clean || SITE_NAMES[site.kind] || '在线视频',
      startedAt: Date.now() - (m ? m.t * 1000 : 0), media: m };
    if (!send(sitePayload())) {
      hostLive = prevLive;
      hostSite = prevSite;
      return false;
    }
    return true;
  }

  // Forget the live state WITHOUT telling guests (the hand-off already sent the next state).
  function stopLiveSilent() {
    hostLive = null;
  }

  function broadcastLiveStop() {
    if (!hostLive) return;
    hostLive = null;
    if (isHost() || iControl()) send(hostSite ? sitePayload() : stopped());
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
    if (!iControl() || !isInCinema()) return;
    const cinema = cinemaApi();
    const video = cinema && cinema.isSiteOnWall && cinema.isSiteOnWall() ? null : localVideo();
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
    } else if (tvHandling()) {
      // DIRECT -> LIVE: keep the guests' last picture until broadcastLive() replaces it (no blank flash).
    } else if (hostSite) {
      const state = sitePayload();
      if (force || siteChanged(state)) send(state);
    } else if (isHost() && lastSent && lastSent.mode !== 'none') {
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
    const cinema = cinemaApi();
    const video = cinema && cinema.isSiteOnWall && cinema.isSiteOnWall() ? null : localVideo();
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

  const remoteTarget = () => (protocol() ? Math.max(0, protocol().projectPlaybackPos(remote, serverNow())) : 0);

  // byUser: a banner click may fall back to a new tab; auto-loading never leaves the 3D room.
  function openSite(byUser = false) {
    if (!remote || remote.mode !== 'site') return false;
    const site = parseSite(remote.src);
    if (!site) return false;
    const start = Math.floor(remoteTarget());
    const cinema = cinemaApi();
    if (cinema && cinema.openRemoteSite) {
      const ok = cinema.openRemoteSite(site.src, start, { park: true, title: remote.title }) !== false;
      if (ok) {
        follow = { src: site.src, kind: site.kind, playing: null, rate: 1, cmdAt: 0, seekAt: Date.now(),
          loadStart: site.kind === 'douyin' ? 0 : start, loadAt: Date.now() };
        return true;
      }
      if (!byUser) return false;
    } else if (!byUser) return false;
    const url = new URL(site.src);
    if (start > 0) url.searchParams.set('t', String(start));
    if (typeof document !== 'undefined' && document.createElement) {
      const a = document.createElement('a');
      a.href = url.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    }
    return true;
  }

  const remoteSrc = () => { const site = remote && parseSite(remote.src); return site ? site.src : ''; };
  const siteOnWall = () => !!(cinemaApi() && cinemaApi().isSiteOnWall && cinemaApi().isSiteOnWall());

  // Bilibili / Douyin / Vimeo browser embeds cannot be paused or seeked from here: detect when the
  // guest drifted away. The Mac app's native wall follows play/pause/seek/rate itself (syncMedia).
  function bilibiliOutOfSync() {
    if (!remote || remote.mode !== 'site' || !follow || !MANUAL_SYNC_KINDS.includes(follow.kind) || follow.src !== remoteSrc()) return false;
    if (!siteOnWall()) return false;
    const cinema = cinemaApi();
    if (cinema && cinema.currentSiteKind && cinema.currentSiteKind() === 'native') return false;
    if (!remote.playing) return true;
    const expected = follow.loadStart + (Date.now() - follow.loadAt) / 1000;
    return Math.abs(remoteTarget() - expected) > 5;
  }

  // Same video on the wall: drive YouTube / Vimeo embeds or native Mac WallWebView without reloading.
  function followSite(cinema) {
    if (!follow || follow.src !== remoteSrc() || !siteOnWall()) return;
    const kind = cinema.currentSiteKind ? cinema.currentSiteKind() : '';
    if (!cinema.controlSiteEmbed || (kind !== 'youtube' && kind !== 'vimeo' && kind !== 'native')) return;
    const now = Date.now();
    const known = cinema.siteEmbedPlaying ? cinema.siteEmbedPlaying() : null;
    if (follow.playing !== remote.playing || (known !== null && known !== remote.playing && now - follow.cmdAt > 2000)) {
      if (cinema.controlSiteEmbed(remote.playing ? 'playVideo' : 'pauseVideo')) {
        follow.playing = remote.playing;
        follow.cmdAt = now;
      }
    }
    if (follow.rate !== remote.rate && cinema.controlSiteEmbed('setPlaybackRate', [remote.rate])) follow.rate = remote.rate;
    const pos = cinema.siteEmbedTime ? cinema.siteEmbedTime() : null;
    const target = remoteTarget();
    if (pos !== null && Math.abs(target - pos) > EMBED_SEEK_S && now - follow.seekAt > 3000) {
      if (cinema.controlSiteEmbed('seekTo', [Math.floor(target), true])) follow.seekAt = now;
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
    open.addEventListener('click', () => { open.blur(); openSite(true); renderBanner(); });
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
    unmute.textContent = '🔊 开启声音';
    unmute.addEventListener('click', () => {
      unmute.blur();
      const cinema = cinemaApi();
      if (remote && remote.mode === 'site') {
        if (cinema && cinema.unmuteSiteEmbed) cinema.unmuteSiteEmbed(remote.playing);
        renderBanner();
        return;
      }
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
    // Direct sync not working for this guest (e.g. YouTube blocked on their network): ask for the live TV.
    const live = document.createElement('button');
    live.type = 'button';
    live.textContent = '📡 远端直播串流';
    live.addEventListener('click', () => {
      live.blur();
      const n = net();
      if (n && typeof n.requestLiveTv === 'function') n.requestLiveTv();
    });
    const direct = document.createElement('button');
    direct.type = 'button';
    direct.textContent = '✨ 切回本地原画同步';
    direct.addEventListener('click', () => { direct.blur(); net()?.resumeAutoDirect?.(); });
    box.append(text, open, unmute, live, direct, close);
    return { box, text, open, unmute, live, direct };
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
    const noted = Date.now() < noteUntil;
    // The way back from the live picture cannot be dismissed away.
    const forced = !!remote && remote.mode === 'live' && remote.forced;
    const who = remote && remote.fromGuest ? remote.byName : '房主';
    const show = !!remote && remote.mode !== 'none' && (isGuest() || noted || (isHost() && remote.mode === 'live'))
      && (dismissed !== lastRevisionKey() || forced || noted) && inLiveRoom;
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
    if (remote.mode === 'live') message = anyLiveOnScreen ? `${who}正在实时投屏《${title}》`
      : `${who}正在实时投屏《${title}》· 正在接收画面…`;
    else if (remote.mode === 'site') {
      message = `${who}正在播放《${title}》`;
      if (bilibiliOutOfSync()) {
        if (follow && follow.kind === 'douyin') {
          message += remote.playing ? ' · 抖音网页端无法同步进度条，点「重新播放」可重播' : ' · 房主已暂停（抖音网页端需手动暂停）';
        } else {
          message += remote.playing ? ' · 房主调整了进度，点「重新同步」跟上' : ' · 房主已暂停（B 站画面需手动暂停）';
        }
      } else if (!remote.playing) message += ' · 已暂停';
    }
    else if (blocked) message = `${who}正在放映《${title}》— 浏览器拦截了自动播放，请点一下播放键`;
    else if (localVideo()) message = `正在与${who}同步《${title}》`;
    else message = `${who}正在放映本地片《${title}》— 拖入或选择同一影片自动同步`;
    if (noted) message = `${note} · ${message}`;
    if (banner.text.textContent !== message) banner.text.textContent = message;
    banner.direct.hidden = !forced;
    const cinema = cinemaApi();
    const onWall = remote.mode === 'site' && siteOnWall();
    const resync = remote.mode === 'site' && onWall && bilibiliOutOfSync() && remote.playing;
    banner.open.hidden = remote.mode !== 'site' || (onWall && !resync);
    const openLabel = resync ? (follow && follow.kind === 'douyin' ? '🔄 重新播放' : '🔄 重新同步') : '打开同步观看';
    if (banner.open.textContent !== openLabel) banner.open.textContent = openLabel;
    const video = cinemaVideo();
    if (remote.mode === 'site') {
      const siteMuted = !!(cinema && cinema.isSiteEmbedMuted && cinema.isSiteEmbedMuted());
      if (banner.unmute.textContent !== '🔊 开启声音') banner.unmute.textContent = '🔊 开启声音';
      banner.unmute.hidden = !siteMuted;
      banner.live.hidden = false;
    } else {
      banner.live.hidden = true;
      const isMuted = (liveOnScreen() && video && video.muted && !cinemaApi()?.isLiveStaged?.()) || (webLive && web && web.isLiveMuted && web.isLiveMuted());
      if (banner.unmute.textContent !== '🔊 开启声音') banner.unmute.textContent = '🔊 开启声音';
      banner.unmute.hidden = !(remote.mode === 'live' && anyLiveOnScreen && isMuted);
    }
    banner.box.hidden = false;
  }

  // Every guest (Chrome, Safari, iPad, Mac app) gets the host's video right on the 3D cinema wall.
  // Missing clock samples just mean offset 0, so the video appears immediately.
  function autoLoadSite() {
    const cinema = cinemaApi();
    const room = typeof scene !== 'undefined' ? scene : '';
    if (!remote || remote.mode !== 'site' || !cinema || !cinema.openRemoteSite) return;
    if (room !== CINEMA_ROOM) {
      // Leaving the cinema closes the wall; coming back loads the film again.
      if (!siteOnWall()) autoLoaded = -1;
      return;
    }
    if (autoLoaded === remote.src) { followSite(cinema); return; }
    if (!parseSite(remote.src)) return;
    if (openSite(false)) autoLoaded = remote.src;
  }

  // True when somebody else now has the screen: net.js then ends this player's own live picture.
  function onSync(state, options) {
    if (!state || !['none', 'file', 'site', 'live'].includes(state.mode)) return false;
    const revision = Number.isFinite(state.revision) ? state.revision : 0;
    if (revision <= lastRevision) return false;
    lastRevision = revision;
    const from = typeof state.controllerId === 'string' ? state.controllerId : '';
    const mine = from ? from === selfId() : !!(options && options.isHost);
    // The relay puts all states in one order. What arrives between our claim and its echo came before the
    // claim, so it must not make us give the screen up (two people pressing play at once would both stop).
    if (!mine && liveSentAt && Date.now() - liveSentAt < 3000) return false;
    if (mine) liveSentAt = 0;
    // Heartbeats of someone we already follow take nothing from us.
    const took = !!from && (from !== controllerId || (state.mode === 'live' && !(remote && remote.mode === 'live')));
    controllerId = from;
    if (mine) {
      if (remote && remote.mode === 'live') remote = null;      // their picture has given way to ours
      return false;
    }
    // Say so when someone else changes the film or its progress (heartbeats pass unremarked).
    if (from && remote && state.mode !== 'none') {
      const what = state.src !== remote.src ? '切换了影片'
        : state.playing !== remote.playing || Math.abs(state.pos - remoteTarget()) > EMBED_SEEK_S ? '调整了进度' : '';
      if (what) { note = `🎬 ${String(state.controllerName || '朋友').slice(0, 24)} ${what}`; noteUntil = Date.now() + 4000; }
    }
    // Whoever follows a friend drops their own idea of the film, so they cannot push it back.
    if (from) hostSite = hostLive = lastSent = null;
    if (!remote || state.src !== remote.src) matched = false;
    appliedAt = Date.now();
    const prevAutoLoaded = autoLoaded;
    remote = {
      mode: state.mode,
      src: typeof state.src === 'string' ? state.src : '',
      title: protocol() ? protocol().sanitizeText(state.title || '', 120) : String(state.title || '').slice(0, 120),
      playing: !!state.playing,
      pos: Number.isFinite(state.pos) ? state.pos : 0,
      rate: Number.isFinite(state.rate) ? Math.max(0.5, Math.min(2, state.rate)) : 1,
      serverTime: Number.isFinite(state.serverTime) ? state.serverTime : serverNow(),
      forced: !!state.forced,
      byPeerId: from,
      byName: String(state.controllerName || '朋友').slice(0, 24),
      fromGuest: !!from && from !== (net()?.hostPeerId?.() || from),
    };
    if (remote.mode !== 'site') {
      autoLoaded = -1;
      follow = null;
      if (remote.mode === 'none' && prevAutoLoaded !== -1) {
        const cinema = cinemaApi();
        if (cinema && cinema.stopWallProjection) cinema.stopWallProjection();
      }
    }
    if (remote.mode !== 'file') { releaseRate(); blocked = false; }
    tick();
    return took;
  }

  function tick(force = false) {
    if (typeof document === 'undefined') return;
    const video = cinemaVideo();
    if (video) watch(video);
    if ((isHost() || isGuest()) && (iControl() || hostLive)) hostTick(force);
    else if (isGuest() || isHost()) {
      correctDrift();
      autoLoadSite();
    }
    renderBanner();
  }

  function reset() {
    const prevAutoLoaded = autoLoaded;
    releaseRate();
    samples = [];
    clockOffsetMs = 0;
    remote = null;
    hostSite = null;
    hostLive = null;
    follow = null;
    controllerId = '';
    actionUntil = appliedAt = noteUntil = liveSentAt = 0;
    matched = false;
    lastRevision = -1;
    lastSent = null;
    dismissed = -1;
    autoLoaded = -1;
    blocked = false;
    if (banner) banner.box.remove();
    banner = null;
    if (prevAutoLoaded !== -1) {
      const cinema = cinemaApi();
      if (cinema && cinema.stopWallProjection) cinema.stopWallProjection();
    }
  }

  root.houseCinemaSync = Object.freeze({
    reset, recordPong, serverNow, onSync, onLocalAction, tick, broadcastSite, updateSiteMedia, broadcastStop, broadcastLive, broadcastLiveStop,
    updateLiveTitle, parseSite, isDirectEligible, liveToSite, stopLiveSilent,
    isHostLive: () => !!(isHost() && hostLive),
    hostSiteKind: () => (iControl() && hostSite && !hostLive ? hostSite.kind : ''),
    isController: iControl,
    // What someone else is showing, and who ('' for a relay too old to say: then it is the host).
    remoteMode: () => (remote ? remote.mode : 'none'),
    liveBy: () => (remote && remote.mode === 'live' ? remote.byPeerId : ''),
    isLive: () => !!(remote && remote.mode === 'live'),
    liveTitle: () => (remote && remote.mode === 'live' ? remote.title : ''),
  });
})();
