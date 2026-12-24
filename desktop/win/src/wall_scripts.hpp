// wall_scripts.hpp - every script the shell injects into its WebView2 pages. Portable C++20.
//
// Ported 1:1 from desktop/mac/HouseDesktop.swift; what differs is WebView2's:
//   * All scripts share window.chrome.webview.postMessage, so each message names itself in `__houseMsg`.
//     Unlike WebKit's separate handlers and private script world, the wall page itself can post the same
//     messages: the receiver must check the sender's origin and every field, and treat all of it as claims.
//   * AddScriptToExecuteOnDocumentCreated also runs inside iframes, so the injected scripts leave unless
//     they are in the top frame. The house's bridge carries the Shared TV secret and also checks the host.
//   * ExecuteScript takes no arguments: values are written in as JSON literals, never spliced as text.
//
// The literals hold UTF-8 text (compile with /utf-8 on MSVC) and stay below MSVC's 16,380-byte limit each.
#pragma once

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <initializer_list>
#include <optional>
#include <string>
#include <string_view>

#include "json_mini.hpp"

namespace house {

static_assert(std::string_view("暂停").size() == 6 && static_cast<unsigned char>("暂停"[0]) == 0xE6,
              "wall_scripts.hpp needs UTF-8 string literals: compile with /utf-8");

namespace scripts {

/// The ONE <video> picker shared by the reporter, the audio tap and syncMedia: a playing video always wins,
/// then the largest. Multi-<video> feeds (Douyin) must report and control the same element.
inline constexpr std::string_view kVideoPicker = R"JS(  const pick = () => {
    let best = null, bestArea = -1;
    for (const v of document.querySelectorAll('video')) {
      if (!(v.readyState >= 1) && v.paused) continue;
      const area = (v.videoWidth || v.clientWidth || 0) * (v.videoHeight || v.clientHeight || 0)
        + (v.paused ? 0 : 1e9);
      if (area > bestArea) { best = v; bestArea = area; }
    }
    return best;
  };
)JS";

inline constexpr std::string_view kMediaReporterHead = R"JS((() => {
  'use strict';
  if (window.top !== window) return;
  const handler = window.chrome && window.chrome.webview;
  if (!handler) return;
)JS";
inline constexpr std::string_view kMediaReporterBody = R"JS(  const host = String(location.hostname || '').toLowerCase();
  const isDouyin = host === 'douyin.com' || host.endsWith('.douyin.com');
  const douyinVid = v => {
    const own = v.closest && v.closest('[data-e2e-vid]');
    const slide = own || document.querySelector('[data-e2e="feed-active-video"][data-e2e-vid], [data-e2e="feed-active-video"] [data-e2e-vid]');
    const vid = slide ? String(slide.getAttribute('data-e2e-vid') || '') : '';
    return /^\d{15,22}$/.test(vid) ? vid : '';
  };
  const report = () => {
    try {
      const v = pick();
      if (!v) return;
      const t = Number(v.currentTime), rate = Number(v.playbackRate);
      if (!Number.isFinite(t) || t < 0 || !Number.isFinite(rate)) return;
      const message = { __houseMsg: 'media', t, paused: Boolean(v.paused), rate };
      if (isDouyin) {
        const vid = douyinVid(v);
        if (vid) message.vid = vid;
      }
      handler.postMessage(message);
    } catch (_) {}
  };
  for (const type of ['play', 'pause', 'seeked', 'ratechange', 'loadedmetadata']) {
    document.addEventListener(type, report, true);
  }
  setInterval(report, 1500);
})();)JS";

inline constexpr std::string_view kTvAudioTapHead = R"JS((() => {
  'use strict';
  if (window.top !== window || window.__houseTvTap) return;
  const handler = window.chrome && window.chrome.webview;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!handler || typeof AC !== 'function') return;
)JS";
inline constexpr std::string_view kTvAudioTapBody = R"JS(  const host = String(location.hostname || '').toLowerCase();
  const isMseHost = /(^|\.)(youtube\.com|bilibili\.com|douyin\.com|vimeo\.com|iqiyi\.com|netflix\.com|music\.163\.com)$/.test(host);
  const pickMedia = () => {
    const v = pick();
    if (v && (!v.paused || v.currentSrc)) return v;
    const audios = [...document.querySelectorAll('audio')].filter(a => a.currentSrc && !a.ended);
    return audios.find(a => !a.paused) || audios[0] || v || null;
  };
  // One shared document AudioContext + WeakMap<video, MediaElementAudioSourceNode>.
  // source -> ctx.destination stays connected permanently so the host always hears full stereo sound.
  const taps = window.__houseTvTaps || (window.__houseTvTaps = new WeakMap());
  let sharedCtx = null, active = false, branch = null, timer = 0, busy = false;
  const readable = v => {
    const src = String(v.currentSrc || '');
    if (src.startsWith('blob:')) return isMseHost || v.crossOrigin === 'anonymous';
    return src.startsWith(location.origin + '/');
  };
  const running = ctx => ctx.state === 'running' ? Promise.resolve(true) : Promise.race([
    Promise.resolve().then(() => ctx.resume()).then(() => ctx.state === 'running', () => false),
    new Promise(done => setTimeout(() => done(false), 1000)),
  ]);
  const getSharedCtx = async () => {
    if (sharedCtx && sharedCtx.state !== 'closed') return (await running(sharedCtx)) ? sharedCtx : null;
    let ctx;
    try { ctx = new AC(); } catch (_) { return null; }
    // Never bind a video to a suspended AudioContext: that would silence the host.
    if (!(await running(ctx))) { ctx.close().catch(() => {}); return null; }
    sharedCtx = ctx;
    return ctx;
  };
  const tapFor = async v => {
    if (!readable(v)) return null;
    const cached = taps.get(v);
    if (cached) return (await running(cached.ctx)) ? cached : null;
    const ctx = await getSharedCtx();
    if (!ctx || !readable(v) || taps.has(v)) return taps.get(v) || null;
    let source;
    try { source = ctx.createMediaElementSource(v); } catch (_) { return null; }
    source.connect(ctx.destination);
    const tap = { ctx, source };
    taps.set(v, tap);
    return tap;
  };
  const toBase64 = bytes => {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x2000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x2000));
    return btoa(s);
  };
  const openBranch = (v, tap) => {
    const { ctx, source } = tap;
    const node = ctx.createScriptProcessor(2048, 2, 2);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    let silenceTail = 0;
    node.onaudioprocess = event => {
      if (!active) return;
      const input = event.inputBuffer;
      const left = input.getChannelData(0);
      const right = input.numberOfChannels > 1 ? input.getChannelData(1) : left;
      const n = left.length;
      let loud = false;
      for (let i = 0; i < n; i++) {
        if (Math.abs(left[i]) > 1e-4 || Math.abs(right[i]) > 1e-4) { loud = true; break; }
      }
      if (loud) silenceTail = 3;
      else if (silenceTail > 0) silenceTail--;
      else return;
      const pcm = new DataView(new ArrayBuffer(n * 4));
      for (let i = 0; i < n; i++) {
        pcm.setInt16(i * 4, Math.max(-1, Math.min(1, left[i])) * 32767, true);
        pcm.setInt16(i * 4 + 2, Math.max(-1, Math.min(1, right[i])) * 32767, true);
      }
      try { handler.postMessage({ __houseMsg: 'tvAudio', sr: ctx.sampleRate, pcm: toBase64(new Uint8Array(pcm.buffer)) }); } catch (_) {}
    };
    source.connect(node);
    node.connect(mute);
    mute.connect(ctx.destination);
    branch = { v, tap, node, mute };
  };
  // Removes only the capture branch; source -> speakers is never touched.
  const closeBranch = () => {
    const b = branch;
    branch = null;
    if (!b) return;
    b.node.onaudioprocess = null;
    try { b.tap.source.disconnect(b.node); } catch (_) {}
    try { b.node.disconnect(); } catch (_) {}
    try { b.mute.disconnect(); } catch (_) {}
  };
  const check = async () => {
    if (!active || busy) return;
    const v = pickMedia();
    if (branch && branch.v === v && readable(v) && branch.tap.ctx.state === 'running') return;
    closeBranch();
    if (!v || !readable(v)) return;
    busy = true;
    try {
      const tap = await tapFor(v);
      if (tap && active && !branch && pickMedia() === v && readable(v)) openBranch(v, tap);
    } catch (_) {
    } finally { busy = false; }
  };
  const onPlay = () => { check(); };
  const GESTURES = ['pointerdown', 'keydown', 'click'];
  Object.defineProperty(window, '__houseTvTap', { value: on => {
    if (on) {
      if (!active) {
        active = true;
        document.addEventListener('play', onPlay, true);
        for (const g of GESTURES) document.addEventListener(g, onPlay, true);
        timer = setInterval(check, 1000);
      }
      check();
    } else {
      active = false;
      clearInterval(timer);
      timer = 0;
      document.removeEventListener('play', onPlay, true);
      for (const g of GESTURES) document.removeEventListener(g, onPlay, true);
      closeBranch();
    }
  } });
})();)JS";

// applyWallFill, in five pieces cut between statements. `active` and `isParked` are declared before the first.
inline constexpr std::string_view kFillStyle = R"JS(  let style = document.getElementById('__houseWallFillCSS');
  if (!style) {
    style = document.createElement('style');
    style.id = '__houseWallFillCSS';
    style.textContent = `
      html.__houseWallFill, html.__houseWallFill body {
        overflow: hidden !important; background: #000 !important;
      }
      html.__houseWallFill ytd-masthead,
      html.__houseWallFill #masthead-container,
      html.__houseWallFill #below,
      html.__houseWallFill #secondary,
      html.__houseWallFill #guide,
      html.__houseWallFill tp-yt-app-drawer,
      html.__houseWallFill ytd-mini-guide-renderer { display: none !important; }
      html.__houseWallFill ytd-watch-flexy,
      html.__houseWallFill #page-manager,
      html.__houseWallFill #primary,
      html.__houseWallFill #player,
      html.__houseWallFill #player-container-outer,
      html.__houseWallFill #player-container-inner,
      html.__houseWallFill #player-container,
      html.__houseWallFill ytd-player,
      html.__houseWallFill #container.ytd-player {
        transform: none !important; contain: none !important; overflow: visible !important;
      }
      html.__houseWallFill #movie_player,
      html.__houseWallFill .html5-video-player {
        position: fixed !important; inset: 0 !important;
        width: 100vw !important; height: 100vh !important;
        max-width: none !important; max-height: none !important;
        margin: 0 !important; padding: 0 !important;
        z-index: 2147483647 !important; background: #000 !important;
      }
      html.__houseWallFill #movie_player .html5-video-container,
      html.__houseWallFill .html5-video-player .html5-video-container {
        width: 100% !important; height: 100% !important;
      }
      html.__houseWallFill #movie_player video,
      html.__houseWallFill .html5-video-player video {
        position: absolute !important; inset: 0 !important;
        width: 100% !important; height: 100% !important;
        left: 0 !important; top: 0 !important;
        object-fit: contain !important;
      }
      /* Bilibili: hide top header, comments AND the bottom white danmaku-send bar */
      html.__houseWallFill .bili-header,
      html.__houseWallFill .right-container,
      html.__houseWallFill #commentapp,
      html.__houseWallFill .bpx-player-sending-area,
      html.__houseWallFill .bpx-player-sending-bar,
      html.__houseWallFill .bpx-player-dm-root-sending { display: none !important; }
      html.__houseWallFill .bpx-player-container {
        position: fixed !important; inset: 0 !important;
        width: 100vw !important; height: 100vh !important;
        max-width: none !important; max-height: none !important;
        z-index: 2147483647 !important; background: #000 !important;
      }
      html.__houseWallFill .bpx-player-primary-area,
      html.__houseWallFill .bpx-player-video-area,
      html.__houseWallFill .bpx-player-video-perch,
      html.__houseWallFill .bpx-player-video-wrap {
        width: 100% !important; height: 100% !important;
      }
      html.__houseWallFill .bpx-player-video-wrap video {
        width: 100% !important; height: 100% !important;
        object-fit: contain !important;
      }
      /* Netflix, iQIYI, Douyin full-bleed players + strip danmaku/comment input & login nudges */
      html.__houseWallFill .watch-video,
      html.__houseWallFill .NFPlayer,
      html.__houseWallFill .iqp-player,
      html.__houseWallFill #flashbox,
      html.__houseWallFill .xgplayer {
        position: fixed !important; inset: 0 !important;
        width: 100vw !important; height: 100vh !important;
        max-width: none !important; max-height: none !important;
        z-index: 2147483647 !important; background: #000 !important;
      }
      html.__houseWallFill .watch-video video,
      html.__houseWallFill .iqp-player video,
      html.__houseWallFill .xgplayer video {
        width: 100% !important; height: 100% !important;
        object-fit: contain !important;
      }
      html.__houseWallFill .xgplayer xg-danmu-send,
      html.__houseWallFill .xgplayer [class*="danmaku-input"],
      html.__houseWallFill .xgplayer [class*="danmu-input"],
      html.__houseWallFill .xgplayer [class*="danmu-send"],
      html.__houseWallFill .xgplayer [class*="DanmakuInput"],
      html.__houseWallFill .xgplayer [class*="login-guide"],
      html.__houseWallFill .xgplayer [class*="LoginGuide"],
      html.__houseWallFill .xgplayer [class*="clarity-tip"],
      html.__houseWallFill .xgplayer [class*="quality-tip"],
      html.__houseWallFill .xgplayer .xg-center-grid,
      html.__houseWallFill .iqp-barrage-input { display: none !important; }
      /* While parked in 3D roaming: pure uninterrupted cinema (hide bottom control bars, keep subtitles) */
      html.__houseWallFill.__houseWallParked xg-controls,
      html.__houseWallFill.__houseWallParked .xgplayer-controls,
      html.__houseWallFill.__houseWallParked .bpx-player-control-wrap,
      html.__houseWallFill.__houseWallParked .ytp-chrome-bottom,
      html.__houseWallFill.__houseWallParked .ytp-chrome-top,
      html.__houseWallFill.__houseWallParked .ytp-gradient-bottom,
      html.__houseWallFill.__houseWallParked .ytp-gradient-top,
      html.__houseWallFill.__houseWallParked .iqp-bottom { opacity: 0 !important; pointer-events: none !important; }
      video.__houseWallFillVideo {
        position: fixed !important; inset: 0 !important;
        width: 100vw !important; height: 100vh !important;
        max-width: none !important; max-height: none !important;
        z-index: 2147483647 !important; background: #000 !important;
        object-fit: contain !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }
)JS";

inline constexpr std::string_view kFillLyrics = R"JS(  document.querySelectorAll('video.__houseWallFillVideo').forEach(v => v.classList.remove('__houseWallFillVideo'));
  document.querySelectorAll('[data-house-hidden]').forEach(el => {
    el.style.removeProperty('display');
    el.removeAttribute('data-house-hidden');
  });
  const host = location.hostname || '', path = location.pathname || '';
  const isNetease = /(^|\.)music\.163\.com$/i.test(host);
  if (isNetease && !window.__houseNeteaseLrc) {
    const cache = new Map(), inflight = new Set();
    const parseLrc = raw => {
      const out = [];
      for (const line of String(raw || '').split(/\r?\n/)) {
        const tags = [...line.matchAll(/\[(\d{1,3}):(\d{1,2})(?:\.(\d{1,3}))?\]/g)];
        if (!tags.length) continue;
        const text = line.replace(/\[\d{1,3}:\d{1,2}(?:\.\d{1,3})?\]/g, '').trim();
        if (!text) continue;
        for (const m of tags) {
          const ms = m[3] ? Number(m[3].padEnd(3, '0').slice(0, 3)) / 1000 : 0;
          out.push({ t: Number(m[1]) * 60 + Number(m[2]) + ms, text });
        }
      }
      out.sort((a, b) => a.t - b.t);
      return out;
    };
    const parseSec = str => {
      const a = document.querySelector('audio');
      if (a && Number.isFinite(a.currentTime) && a.currentTime > 0) return a.currentTime;
      const m = /(\d{1,3}):(\d{1,2})/.exec(String(str || ''));
      return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
    };
    const songIdNow = () => {
      const link = document.querySelector('#g_player a[href*="song?id="], .m-playbar a[href*="song?id="]');
      const m1 = /song\?id=(\d{1,16})/.exec(link?.getAttribute('href') || '');
      if (m1) return m1[1];
      const m2 = /song\?id=(\d{1,16})/.exec(location.hash || location.search || '');
      return m2 ? m2[1] : '';
    };
    const ensure = id => {
      if (!id || cache.has(id) || inflight.has(id)) return;
      inflight.add(id);
      fetch('/api/song/lyric?id=' + id + '&lv=1&kv=1&tv=-1', { credentials: 'same-origin' })
        .then(r => r.ok ? r.json() : null)
        .then(data => {
          const parsed = parseLrc(data?.lrc?.lyric || '');
          cache.set(id, parsed);
        })
        .catch(() => {})
        .finally(() => { inflight.delete(id); });
    };
    const read = (id, timeStr) => {
      if (id) ensure(id);
      const lrc = id ? cache.get(id) : null;
      if (lrc && lrc.length) {
        const sec = parseSec(timeStr) + 0.15;
        let idx = 0;
        for (let i = 0; i < lrc.length; i++) { if (lrc[i].t <= sec) idx = i; else break; }
        return { texts: lrc.map(x => x.text), activeIdx: idx };
      }
      const rawLines = [...document.querySelectorAll('#g_playlist .listlyric p, .listlyric p')]
        .filter(p => (p.textContent || '').trim());
      if (rawLines.length) {
        return { texts: rawLines.map(p => (p.textContent || '').trim()), activeIdx: rawLines.findIndex(p => p.classList.contains('z-sel')) };
      }
      return { texts: [], activeIdx: -1 };
    };
    window.__houseNeteaseLrc = { songIdNow, read };
  }
  if (!active) {
    document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
    if (window.__houseNeteaseVinyl) window.__houseNeteaseVinyl.set(false, false);
    if (isNetease && !window.__houseNeteaseMetaTimer && window.chrome?.webview) {
      let lastSig = '';
      const pushLite = () => {
        if (window.__houseNeteaseVinyl?.active?.()) return;
        const ply = document.querySelector('#g_player .ply, .m-playbar .ply');
        const isPlaying = !!(ply && (ply.classList.contains('pas') || /暂停/.test(ply.title || '')));
        const nameNode = document.querySelector('#g_player .fc1.f-fl, .m-playbar .name');
        const artNode = document.querySelector('#g_player .by, .m-playbar .by');
        const imgNode = document.querySelector('#g_player .head img, .m-playbar .head img');
        const timeNode = document.querySelector('#g_player .time, .m-playbar .time');
        const songId = window.__houseNeteaseLrc?.songIdNow?.() || '';
        const songUrl = songId ? 'https://music.163.com/#/song?id=' + songId : '';
        const rawTitle = (nameNode?.textContent || '').trim();
        const rawArtist = (artNode?.textContent || '').trim();
        const timeStr = (timeNode?.textContent || '').trim();
        const lrc = window.__houseNeteaseLrc?.read?.(songId, timeStr) || { texts: [], activeIdx: -1 };
        let hiCover = (imgNode?.getAttribute('src') || '').trim().replace(/param=\d+y\d+/i, 'param=420y420');
        if (hiCover.startsWith('//')) hiCover = 'https:' + hiCover;
        else if (/^http:\/\//i.test(hiCover)) hiCover = hiCover.replace(/^http:\/\//i, 'https://');
        if (!rawTitle && !songUrl) return;
        const sig = [rawTitle, rawArtist, isPlaying ? 1 : 0, timeStr, songUrl, hiCover, lrc.texts.length, lrc.activeIdx].join('|');
        if (sig === lastSig) return;
        lastSig = sig;
        try {
          window.chrome.webview.postMessage({
            __houseMsg: 'stereoMeta',
            title: rawTitle.slice(0, 120), artist: rawArtist.slice(0, 120),
            playing: isPlaying, time: timeStr.slice(0, 40),
            lyrics: lrc.texts.slice(0, 160), activeIdx: lrc.activeIdx, coverUrl: hiCover.slice(0, 512), songUrl,
          });
        } catch (_) {}
      };
      pushLite();
      window.__houseNeteaseMetaTimer = setInterval(pushLite, 500);
    }
    window.dispatchEvent(new Event('resize'));
    return;
  }
)JS";

inline constexpr std::string_view kFillVinylStyle = R"JS(  if (isNetease) {
    document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
    if (!window.__houseNeteaseVinyl) {
      const vs = document.createElement('style');
      vs.id = '__houseNeteaseVinylCSS';
      vs.textContent = `
        #__houseVinylStage {
          position: fixed !important; inset: 0 !important; z-index: 2147483646 !important;
          display: none; flex-direction: column;
          background: radial-gradient(ellipse at 28% 48%, #473828 0%, #2d231a 55%, #1d1610 100%);
          color: #f3ece2; font-family: "PingFang SC", "Hiragino Sans GB", -apple-system, sans-serif;
          overflow: hidden; user-select: none;
        }
        #__houseVinylStage.on { display: flex !important; }
        #__houseVinylStage .hv-main {
          flex: 1; display: grid; grid-template-columns: 44% 56%; align-items: center;
          padding: 36px 56px 16px; min-height: 0; gap: 24px;
        }
        #__houseVinylStage .hv-left {
          position: relative; display: flex; align-items: center; justify-content: center;
          height: 100%;
        }
        #__houseVinylStage .hv-arm-hub {
          position: absolute; top: 8%; left: 50%; width: 22px; height: 22px; margin-left: -11px;
          border-radius: 50%; background: #f6f1e9; box-shadow: 0 2px 10px rgba(0,0,0,.45);
          z-index: 4;
        }
        #__houseVinylStage .hv-arm {
          position: absolute; top: calc(8% + 11px); left: 50%; width: 7px; height: 148px;
          margin-left: -3.5px; background: linear-gradient(180deg, #faf6f0, #d8cfc4);
          border-radius: 4px; transform-origin: 50% 0;
          transform: rotate(-36deg); transition: transform .55s cubic-bezier(.22,1,.36,1);
          box-shadow: 0 4px 12px rgba(0,0,0,.45); z-index: 3;
        }
        #__houseVinylStage .hv-arm::after {
          content: ''; position: absolute; bottom: -10px; left: -6px;
          width: 19px; height: 28px; border-radius: 4px; background: #f3ece2;
          transform: rotate(22deg); box-shadow: 0 2px 8px rgba(0,0,0,.5);
        }
        #__houseVinylStage.playing .hv-arm { transform: rotate(-16deg); }
        #__houseVinylStage .hv-disc {
          width: min(360px, 34vw, 56vh); height: min(360px, 34vw, 56vh);
          border-radius: 50%; padding: 14px;
          background: rgba(255, 236, 210, 0.08);
          box-shadow: 0 20px 54px rgba(0, 0, 0, .55), inset 0 0 0 1px rgba(255,255,255,.06);
          display: flex; align-items: center; justify-content: center;
        }
        #__houseVinylStage .hv-vinyl {
          width: 100%; height: 100%; border-radius: 50%;
          background:
            repeating-radial-gradient(circle at 50% 50%,
              rgba(255,255,255,.045) 0px, rgba(255,255,255,.045) 1px,
              rgba(12,10,9,0) 2px, rgba(12,10,9,0) 6px),
            radial-gradient(circle at 50% 50%, #1d1a18 0%, #0b0a09 62%, #191614 100%);
          display: flex; align-items: center; justify-content: center;
          animation: hvSpin 24s linear infinite; animation-play-state: paused;
          box-shadow: inset 0 0 24px rgba(0,0,0,.9);
        }
        #__houseVinylStage.playing .hv-vinyl { animation-play-state: running; }
        @keyframes hvSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        #__houseVinylStage .hv-cover {
          width: 64%; height: 64%; border-radius: 50%; object-fit: cover;
          background: radial-gradient(circle at 35% 35%, #d6985e, #6b4328 65%, #2b1a10 100%);
          border: 5px solid #141110; box-shadow: 0 0 18px rgba(0,0,0,.6);
        }
        #__houseVinylStage .hv-right {
          display: flex; flex-direction: column; height: 82%; min-height: 0;
          justify-content: center; padding-right: 18px;
        }
        #__houseVinylStage .hv-title {
          font-size: clamp(22px, 2.5vw, 34px); font-weight: 600; color: #fff8ee;
          margin: 0 0 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        #__houseVinylStage .hv-meta {
          font-size: 14px; color: rgba(235, 220, 200, .64); margin: 0 0 22px;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        #__houseVinylStage .hv-lyrics {
          flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: none;
          -webkit-mask-image: linear-gradient(180deg, transparent 0%, #000 18%, #000 78%, transparent 100%);
          mask-image: linear-gradient(180deg, transparent 0%, #000 18%, #000 78%, transparent 100%);
          padding: 40px 0 80px;
        }
        #__houseVinylStage .hv-lyrics::-webkit-scrollbar { display: none; }
        #__houseVinylStage .hv-line {
          font-size: clamp(15px, 1.45vw, 20px); line-height: 2.25;
          color: rgba(235, 222, 205, .36); transition: color .28s, font-size .28s, transform .28s;
          white-space: pre-wrap;
        }
        #__houseVinylStage .hv-line.active {
          color: #ffffff; font-weight: 600; font-size: clamp(18px, 1.75vw, 24px);
          text-shadow: 0 2px 16px rgba(255, 215, 160, .28);
        }
        #__houseVinylStage .hv-bar {
          height: 64px; padding: 0 28px; display: flex; align-items: center; justify-content: space-between;
          background: rgba(16, 12, 9, .46); border-top: 1px solid rgba(255, 235, 210, .08);
        }
        #__houseVinylStage.parked .hv-bar { opacity: .72; pointer-events: none; }
        #__houseVinylStage .hv-mini {
          display: flex; align-items: center; gap: 12px; min-width: 0; max-width: 34%;
        }
        #__houseVinylStage .hv-mini img {
          width: 40px; height: 40px; border-radius: 6px; object-fit: cover;
          background: #3a2a1e;
        }
        #__houseVinylStage .hv-mini-txt { min-width: 0; }
        #__houseVinylStage .hv-mini-name {
          font-size: 14px; font-weight: 600; color: #fff6ea;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        #__houseVinylStage .hv-mini-art {
          font-size: 12px; color: rgba(235,220,200,.6);
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        #__houseVinylStage .hv-ctrl { display: flex; align-items: center; gap: 14px; }
        #__houseVinylStage .hv-ctrl button {
          border: 0; background: rgba(255,244,230,.1); color: #fff6ea;
          width: 38px; height: 38px; border-radius: 50%; cursor: pointer;
          font-size: 16px; display: inline-flex; align-items: center; justify-content: center;
        }
        #__houseVinylStage .hv-ctrl button.hv-play {
          width: 44px; height: 44px; background: rgba(255,244,230,.22); font-size: 18px;
        }
        #__houseVinylStage .hv-ctrl button:hover { background: rgba(255,244,230,.28); }
        #__houseVinylStage .hv-time { font-size: 12px; color: rgba(235,220,200,.68); min-width: 96px; text-align: right; }
      `;
)JS";

inline constexpr std::string_view kFillVinylStage = R"JS(      (document.head || document.documentElement).appendChild(vs);
      const root = document.createElement('div');
      root.id = '__houseVinylStage';
      const main = document.createElement('div'); main.className = 'hv-main';
      const left = document.createElement('div'); left.className = 'hv-left';
      const hub = document.createElement('div'); hub.className = 'hv-arm-hub';
      const arm = document.createElement('div'); arm.className = 'hv-arm';
      const disc = document.createElement('div'); disc.className = 'hv-disc';
      const vinyl = document.createElement('div'); vinyl.className = 'hv-vinyl';
      const cover = document.createElement('img'); cover.className = 'hv-cover'; cover.alt = '';
      vinyl.appendChild(cover); disc.appendChild(vinyl); left.append(hub, arm, disc);
      const right = document.createElement('div'); right.className = 'hv-right';
      const titleEl = document.createElement('h1'); titleEl.className = 'hv-title';
      const metaEl = document.createElement('p'); metaEl.className = 'hv-meta';
      const lyricsEl = document.createElement('div'); lyricsEl.className = 'hv-lyrics';
      right.append(titleEl, metaEl, lyricsEl);
      main.append(left, right);
      const bar = document.createElement('div'); bar.className = 'hv-bar';
      const mini = document.createElement('div'); mini.className = 'hv-mini';
      const miniImg = document.createElement('img'); miniImg.alt = '';
      const miniTxt = document.createElement('div'); miniTxt.className = 'hv-mini-txt';
      const miniName = document.createElement('div'); miniName.className = 'hv-mini-name';
      const miniArt = document.createElement('div'); miniArt.className = 'hv-mini-art';
      miniTxt.append(miniName, miniArt); mini.append(miniImg, miniTxt);
      const ctrl = document.createElement('div'); ctrl.className = 'hv-ctrl';
      const mkB = (txt, cls, sel) => {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = txt;
        if (cls) b.className = cls;
        b.addEventListener('click', () => {
          const target = document.querySelector(sel);
          if (target) target.click();
        });
        return b;
      };
      const prevB = mkB('⏮', '', '#g_player .prv, .m-playbar .prv');
      const playB = mkB('▶', 'hv-play', '#g_player .ply, .m-playbar .ply');
      const nextB = mkB('⏭', '', '#g_player .nxt, .m-playbar .nxt');
      ctrl.append(prevB, playB, nextB);
      const timeEl = document.createElement('div'); timeEl.className = 'hv-time';
      bar.append(mini, ctrl, timeEl);
      root.append(main, bar);
      (document.body || document.documentElement).appendChild(root);
      let on = false, timer = 0, lastLyricSig = '', lastActiveIdx = -1, openedList = false, lastMetaSig = '';
      const metaHandler = window.chrome && window.chrome.webview;
      const sync = () => {
        if (!on) return;
        const ply = document.querySelector('#g_player .ply, .m-playbar .ply');
        const isPlaying = !!(ply && (ply.classList.contains('pas') || /暂停/.test(ply.title || '')));
        root.classList.toggle('playing', isPlaying);
        playB.textContent = isPlaying ? '⏸' : '▶';
        const nameNode = document.querySelector('#g_player .fc1.f-fl, .m-playbar .name');
        const artNode = document.querySelector('#g_player .by, .m-playbar .by');
        const imgNode = document.querySelector('#g_player .head img, .m-playbar .head img');
        const timeNode = document.querySelector('#g_player .time, .m-playbar .time');
        const rawTitle = (nameNode?.textContent || '').trim();
        const rawArtist = (artNode?.textContent || '').trim();
        const title = rawTitle || '网易云音乐 · 大厅黑胶大屏';
        const artist = rawArtist || '切回选歌界面点播歌曲，此处将同步黑胶与歌词';
        const timeStr = (timeNode?.textContent || '').trim();
        titleEl.textContent = title;
        metaEl.textContent = artist ? '歌手：' + artist : '';
        miniName.textContent = title;
        miniArt.textContent = artist;
        timeEl.textContent = timeStr;
        const rawSrc = (imgNode?.getAttribute('src') || '').trim();
        let hiCover = '';
        if (rawSrc) {
          let hi = rawSrc.replace(/param=\d+y\d+/i, 'param=420y420');
          if (hi.startsWith('//')) hi = 'https:' + hi;
          else if (/^http:\/\//i.test(hi)) hi = hi.replace(/^http:\/\//i, 'https://');
          hiCover = hi;
          if (cover.src !== hi) cover.src = hi;
          if (miniImg.src !== rawSrc) miniImg.src = rawSrc;
        }
        const songId = window.__houseNeteaseLrc?.songIdNow?.() || '';
        const songUrl = songId ? 'https://music.163.com/#/song?id=' + songId : '';
        const lrc = window.__houseNeteaseLrc?.read?.(songId, timeStr) || { texts: [], activeIdx: -1 };
        const texts = lrc.texts;
        const sig = texts.join('\n');
        if (sig !== lastLyricSig) {
          lastLyricSig = sig;
          lyricsEl.replaceChildren();
          if (texts.length) {
            texts.forEach(t => {
              const d = document.createElement('div'); d.className = 'hv-line'; d.textContent = t;
              lyricsEl.appendChild(d);
            });
          } else {
            const d = document.createElement('div'); d.className = 'hv-line active';
            d.textContent = isPlaying ? '♪ 正在加载歌词 / 纯音乐 ♪' : '点顶部「选歌 / 网易云主页」选择曲目播放';
            lyricsEl.appendChild(d);
          }
          lastActiveIdx = -1;
        }
        let curIdx = lastActiveIdx;
        if (texts.length) {
          const activeIdx = lrc.activeIdx;
          if (activeIdx >= 0) curIdx = activeIdx;
          if (activeIdx >= 0 && activeIdx !== lastActiveIdx) {
            lastActiveIdx = activeIdx;
            const nodes = lyricsEl.children;
            for (let i = 0; i < nodes.length; i++) nodes[i].classList.toggle('active', i === activeIdx);
            const cur = nodes[activeIdx];
            if (cur) cur.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }
        if (metaHandler) {
          const mSig = [title, artist, isPlaying ? 1 : 0, timeStr, curIdx, hiCover, texts.length, songUrl].join('|');
          if (mSig !== lastMetaSig) {
            lastMetaSig = mSig;
            try {
              metaHandler.postMessage({
                __houseMsg: 'stereoMeta',
                title: rawTitle.slice(0, 120),
                artist: rawArtist.slice(0, 120),
                playing: isPlaying,
                time: timeStr.slice(0, 40),
                lyrics: texts.slice(0, 160),
                activeIdx: curIdx,
                coverUrl: hiCover.slice(0, 512),
                songUrl,
              });
            } catch (_) {}
          }
        }
      };
      window.__houseNeteaseVinyl = {
        active() { return on; },
        set(enable, parkedNow) {
          on = !!enable;
          root.classList.toggle('on', on);
          root.classList.toggle('parked', !!parkedNow);
          if (on) {
            sync();
            if (!timer) timer = setInterval(sync, 450);
          } else if (timer) {
            clearInterval(timer); timer = 0;
          }
        }
      };
    }
    window.__houseNeteaseVinyl.set(true, isParked);
    return;
  }
)JS";

inline constexpr std::string_view kFillVideo = R"JS(  const isYT = /(^|\.)youtube\.com$/i.test(host);
  const isBili = /(^|\.)bilibili\.com$/i.test(host);
  const isNetflix = /(^|\.)netflix\.com$/i.test(host);
  const isIqiyi = /(^|\.)iqiyi\.com$/i.test(host);
  const isDouyin = /(^|\.)douyin\.com$/i.test(host);
  if (isYT && !/^\/(watch|shorts|live|embed)\b/i.test(path)) {
    document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
    return;
  }
  if (isBili && !/^\/(video|bangumi|cheese|festival)\b/i.test(path) && !/^live\./i.test(host)) {
    document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
    return;
  }
  if (isNetflix && !/^\/watch\b/i.test(path)) {
    document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
    return;
  }
  if (isIqiyi && !/^\/(v_|w_)/i.test(path)) {
    document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
    return;
  }
  if (isDouyin && !/^\/(video|jingxuan|discover|user|follow)/i.test(path) && path === '/') {
    const playing = [...document.querySelectorAll('video')].some(v => !v.paused && v.videoWidth >= 160);
    if (!playing) { document.documentElement.classList.remove('__houseWallFill', '__houseWallParked'); return; }
  }
  const vids = [...document.querySelectorAll('video')].filter(v => (v.videoWidth >= 160 && v.videoHeight >= 90) || !v.paused);
  if (!vids.length) {
    document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
    return;
  }
  const hasKnown = !!document.querySelector('#movie_player, .html5-video-player, .bpx-player-container, .watch-video, .NFPlayer, .iqp-player, .xgplayer');
  document.documentElement.classList.add('__houseWallFill');
  document.documentElement.classList.toggle('__houseWallParked', isParked);
  // Hide Douyin dynamic login-quality toast & danmaku-send box (which use hashed class names).
  if (isDouyin) {
    document.querySelectorAll('.xgplayer div, .xgplayer span, .xgplayer button').forEach(el => {
      if (el.children.length > 4) return;
      const txt = (el.textContent || '').trim();
      if (/^(登录后可发布弹幕|当前观看.+1080P|发条弹幕)/.test(txt)) {
        const box = el.closest('div') || el;
        box.setAttribute('data-house-hidden', '1');
        box.style.setProperty('display', 'none', 'important');
      }
    });
  }
  if (!hasKnown) {
    const best = vids.sort((a, b) => (b.videoWidth * b.videoHeight) - (a.videoWidth * a.videoHeight))[0];
    best.classList.add('__houseWallFillVideo');
  }
  window.dispatchEvent(new Event('resize'));
})();)JS";

/// The body of a function (key, keyCode). The page sees a keydown / keyup; if nothing claims it, up and down
/// scroll and left and right seek a playing video.
inline constexpr std::string_view kWallKeyBody = R"JS(  let doc = document;
  let target = doc.activeElement;
  // Same-origin frames (NetEase, some document viewers) hold the focus themselves.
  while (target && target.tagName === 'IFRAME') {
    let inner = null;
    try { inner = target.contentDocument; } catch (_) {}
    if (!inner) break;
    doc = inner;
    target = inner.activeElement;
  }
  // Never type into a search box or a comment field.
  if (!target || target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|IFRAME)$/.test(target.tagName)) target = doc.body || doc.documentElement;
  const videos = [...doc.querySelectorAll('video')].filter(v => !v.paused && !v.ended);
  const video = videos.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  const before = video ? video.currentTime : 0;
  const make = type => {
    const event = new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true, composed: true });
    Object.defineProperty(event, 'keyCode', { get: () => keyCode });
    Object.defineProperty(event, 'which', { get: () => keyCode });
    return event;
  };
  const down = make('keydown');
  target.dispatchEvent(down);
  target.dispatchEvent(make('keyup'));
  if (down.defaultPrevented) return;
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    // A player that already moved has handled it: never seek twice.
    if (video && Math.abs(video.currentTime - before) < 0.5) video.currentTime = Math.max(0, before + (key === 'ArrowRight' ? 5 : -5));
    return;
  }
  const step = key === 'ArrowDown' ? 260 : -260;
  const scrolls = el => el && el.scrollHeight > el.clientHeight + 4
    && /(auto|scroll)/.test((el.ownerDocument.defaultView || window).getComputedStyle(el).overflowY);
  let box = doc.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
  while (box && box !== doc.body && box !== doc.documentElement && !scrolls(box)) box = box.parentElement;
  if (box && box !== doc.body && box !== doc.documentElement) box.scrollBy({ top: step, behavior: 'smooth' });
  else (doc.defaultView || window).scrollBy({ top: step, behavior: 'smooth' });
)JS";

/// The body of a function (fn, val), after the picker.
inline constexpr std::string_view kSyncMediaBody = R"JS(  const v = pick();
  if (!v) return;
  if (fn === 'playVideo') v.play?.()?.catch?.(() => {});
  else if (fn === 'pauseVideo') v.pause?.();
  else if (fn === 'seekTo' && Number.isFinite(val) && val >= 0) v.currentTime = val;
  else if (fn === 'setPlaybackRate' && Number.isFinite(val)) v.playbackRate = Math.max(0.5, Math.min(2, val));
)JS";

/// The body of a function (songId, playing, pos, dur).
inline constexpr std::string_view kSyncStereoBody = R"JS(  const ply = document.querySelector('#g_player .ply, .m-playbar .ply');
  const isPlaying = !!(ply && (ply.classList.contains('pas') || /暂停/.test(ply.title || '')));
  const link = document.querySelector('#g_player a[href*="song?id="], .m-playbar a[href*="song?id="]');
  const curId = (/song\?id=(\d{1,16})/.exec(link?.getAttribute('href') || '') || [])[1] || '';
  if (songId && songId !== curId) {
    const wantHash = '#/song?id=' + songId;
    if (location.hash !== wantHash) location.hash = wantHash;
    if (playing) {
      clearInterval(window.__houseStereoPlayRetry);
      let tries = 0;
      window.__houseStereoPlayRetry = setInterval(() => {
        tries++;
        try {
          const doc = document.getElementById('g_iframe')?.contentDocument || document;
          const btn = doc.querySelector('[data-res-id="' + songId + '"][data-res-action="play"], .m-lycifo [data-res-action="play"], .u-btn2-2.u-btni-addply');
          if (btn) { btn.click(); clearInterval(window.__houseStereoPlayRetry); return; }
        } catch (_) {}
        if (tries >= 10) clearInterval(window.__houseStereoPlayRetry);
      }, 450);
    }
    return;
  }
  if (ply && isPlaying !== playing) ply.click();
  if (dur > 0 && Number.isFinite(pos) && pos >= 0 && pos < dur) {
    const audio = document.querySelector('audio');
    let cur = audio && Number.isFinite(audio.currentTime) ? audio.currentTime : NaN;
    if (!Number.isFinite(cur)) {
      const t = (document.querySelector('#g_player .time, .m-playbar .time')?.textContent || '');
      const m = /(\d+):(\d{1,2})/.exec(t);
      if (m) cur = +m[1] * 60 + +m[2];
    }
    if (!Number.isFinite(cur) || Math.abs(cur - pos) > 2.5) {
      if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = Math.min(audio.duration - 0.2, pos);
      } else {
        const bar = document.querySelector('.m-pbar .barbg');
        if (bar) {
          const r = bar.getBoundingClientRect();
          if (r.width > 10) {
            const cx = r.left + r.width * Math.max(0, Math.min(0.99, pos / dur));
            const cy = r.top + r.height / 2;
            bar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: cx, clientY: cy }));
            window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: cx, clientY: cy }));
          }
        }
      }
    }
  }
)JS";

[[nodiscard]] inline std::string join(std::initializer_list<std::string_view> parts) {
    std::size_t size = 0;
    for (const std::string_view part : parts) size += part.size();
    std::string out;
    out.reserve(size);
    for (const std::string_view part : parts) out += part;
    return out;
}

}  // namespace scripts

/// Posts { __houseMsg: 'media', t, paused, rate, vid? }. Read-only: never touches the DOM, only reads the picked
/// <video> (plus the clip id on douyin.com, whose feed URL never changes while scrolling).
/// Inject into wall pages with AddScriptToExecuteOnDocumentCreated.
inline const std::string kMediaReporterScript =
    scripts::join({scripts::kMediaReporterHead, scripts::kVideoPicker, scripts::kMediaReporterBody});

/// Posts { __houseMsg: 'tvAudio', sr, pcm } (Base64, Int16LE stereo). Dormant until window.__houseTvTap(true). Reuses
/// ONE document-level AudioContext, taps only readable MSE/same-origin media on known MSE hosts (never risks
/// silencing cross-origin media), and sends 3 trailing silent frames when audio pauses so the receiver's ring
/// flushes cleanly. The fallback for when WASAPI process loopback is not available.
inline const std::string kTvAudioTapScript =
    scripts::join({scripts::kTvAudioTapHead, scripts::kVideoPicker, scripts::kTvAudioTapBody});

/// Esc while a wall page is docked: it cannot bubble into the house's DOM, so the shell walks the house's own
/// overlay priority: multiplayer dialogs before study, stereo, cinema and network room.
inline constexpr std::string_view kDockedEscapeScript =
    R"JS((window.houseNet?.handleEscape?.() || (window.houseStudy?.isOpen?.() ? (window.houseStudy.handleEscape(), true) : (window.houseStereo?.isOpen?.() ? (window.houseStereo.handleEscape(), true) : (window.houseCinema?.isOpen?.() ? (window.houseCinema.handleEscape(), true) : (window.houseWebRoom?.handleEscape ? (window.houseWebRoom.handleEscape(), true) : (window.houseWebRoom?.close?.(), true)))))))JS";

/// window.houseDesktop. Inject into the house with AddScriptToExecuteOnDocumentCreated.
[[nodiscard]] inline std::string make_house_bridge_script(std::string_view tv_token, bool audio_stage) {
    const std::string token = Json::quote(tv_token);
    return scripts::join({R"JS((() => {
  if (window.top !== window || location.protocol !== 'http:' || location.hostname !== '127.0.0.1') return;
  Object.defineProperty(window, 'houseDesktop', {
    value: Object.freeze({
      native: true, platform: 'windows', cutout: true, tvShare: true, pointerLock: true, stereo: true,
      audioStage: )JS", audio_stage ? "true" : "false", R"JS(,
      tvToken: )JS", token, R"JS(,
      postMessage(value) { window.chrome.webview.postMessage(value); }
    }),
    enumerable: true
  });
  if (!window.__renderConfig) window.__renderConfig = { maxDpr: 1.5 };
})();
)JS"});
}

/// Full-bleed video inside the 3D wall screen (hides YouTube / Bilibili search bars and page chrome, keeps subtitles
/// and controls, leaves pages without a player alone), and NetEase's lyrics and vinyl stage.
[[nodiscard]] inline std::string make_wall_fill_script(bool active, bool is_parked) {
    using namespace scripts;
    return join({"(() => {\n  const active = ", active ? "true" : "false", ";\n  const isParked = ", is_parked ? "true" : "false", ";\n",
                 kFillStyle, kFillLyrics, kFillVinylStyle, kFillVinylStage, kFillVideo});
}

/// The key code of one of the four arrows, by its KeyboardEvent.key name.
[[nodiscard]] constexpr std::optional<int> wall_key_code(std::string_view key) noexcept {
    if (key == "ArrowLeft") return 37;
    if (key == "ArrowUp") return 38;
    if (key == "ArrowRight") return 39;
    if (key == "ArrowDown") return 40;
    return std::nullopt;
}

/// One of the house's arrow keys, played on the wall page. "" (run nothing) unless it is one of the four arrows
/// with its own key code.
[[nodiscard]] inline std::string make_wall_key_script(std::string_view key, int key_code) {
    if (wall_key_code(key) != key_code) return {};
    const std::string name = Json::quote(key), code = Json(key_code).dump();
    return scripts::join({"((key, keyCode) => {\n", scripts::kWallKeyBody, "})(", name, ", ", code, ");\n"});
}

/// Drives the picked <video>. "" for any other function name, or a seek / rate that is not finite.
[[nodiscard]] inline std::string make_sync_media_script(std::string_view func, double value) {
    const bool plain = func == "playVideo" || func == "pauseVideo";
    if (!plain && func != "seekTo" && func != "setPlaybackRate") return {};
    if (!std::isfinite(value)) {
        if (!plain) return {};
        value = 0;
    }
    const std::string name = Json::quote(func), number = Json(value).dump();
    return scripts::join({"((fn, val) => {\n", scripts::kVideoPicker, scripts::kSyncMediaBody, "})(", name, ", ", number, ");\n"});
}

/// Follows the room's song in NetEase's web player; does nothing on any host but 163.com. An id that is not
/// 1 to 16 digits is dropped: only play state and position are synced then.
[[nodiscard]] inline std::string make_sync_stereo_script(std::string_view song_id, bool playing, double pos, double dur) {
    const bool digits = !song_id.empty() && song_id.size() <= 16
        && std::all_of(song_id.begin(), song_id.end(), [](char c) { return c >= '0' && c <= '9'; });
    const auto seconds = [](double v) { return Json(std::isfinite(v) && v > 0 ? v : 0.0).dump(); };
    const std::string id = Json::quote(digits ? song_id : std::string_view{}), at = seconds(pos), length = seconds(dur);
    return scripts::join({"((songId, playing, pos, dur) => {\n  if (!/(^|\\.)163\\.com$/i.test(location.hostname)) return;\n",
                          scripts::kSyncStereoBody, "})(", id, ", ", playing ? "true" : "false", ", ", at, ", ", length, ");\n"});
}

}  // namespace house
