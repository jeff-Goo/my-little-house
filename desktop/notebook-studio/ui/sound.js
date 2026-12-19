/* Notebook J · 声音引擎
 *
 * 全部用 Web Audio API 现场合成：开机和弦、打字机键声、按钮咔哒、软盘读写、
 * 揉纸扔废纸篓、系统提示音……没有任何音频文件。
 *
 *   NJSound.unlock()        第一次点击时调用（WebView 的自动播放限制）
 *   NJSound.chime()         开机和弦
 *   NJSound.key(e.key)      打字声（Return / Space / Backspace 各有专属音色）
 *   NJSound.play('click' | 'menu' | 'disk' | 'trash' | 'beep' | 'success' | 'error' | 'zoom' | 'toggle' | 'shutter')
 */
(function () {
  'use strict';

  const STORE_KEY = 'nj.sound.v1';
  const defaults = { muted: false, volume: 0.7, typing: true, ui: true };
  let settings = { ...defaults };
  try { Object.assign(settings, JSON.parse(localStorage.getItem(STORE_KEY) || '{}')); } catch { /* 忽略 */ }

  let ctx = null;
  let master = null;
  let bus = null;
  let reverb = null;
  let noiseBuf = null;
  let lastKeyAt = 0;
  const listeners = new Set();

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch { /* 忽略 */ }
    listeners.forEach(fn => fn({ ...settings }));
  }

  function applyGain() {
    if (!master) return;
    const v = settings.muted ? 0 : settings.volume;
    master.gain.setTargetAtTime(v * 0.9, ctx.currentTime, 0.02);
  }

  function makeImpulse(seconds, decay) {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    master.connect(comp);
    comp.connect(ctx.destination);
    bus = ctx.createGain();
    bus.connect(master);
    reverb = ctx.createConvolver();
    reverb.buffer = makeImpulse(2.6, 2.4);
    const wet = ctx.createGain();
    wet.gain.value = 0.32;
    reverb.connect(wet);
    wet.connect(master);
    const rate = ctx.sampleRate;
    noiseBuf = ctx.createBuffer(1, rate, rate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    applyGain();
    return ctx;
  }

  function unlock() {
    const c = ensure();
    if (!c) return Promise.resolve(false);
    if (c.state === 'running') return Promise.resolve(true);
    return c.resume().then(() => c.state === 'running').catch(() => false);
  }

  function ready(kind) {
    if (!ctx || ctx.state !== 'running' || settings.muted) return false;
    if (kind === 'typing' && !settings.typing) return false;
    if (kind === 'ui' && !settings.ui) return false;
    return true;
  }

  const rnd = (a, b) => a + Math.random() * (b - a);

  /* ---------- 基础积木 ---------- */

  function noise(t, dur, { type = 'bandpass', freq = 2000, q = 1, gain = 0.3, attack = 0.001, dest = bus } = {}) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.playbackRate.value = rnd(0.9, 1.1);
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(dest);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  function tone(t, freq, dur, { type = 'sine', gain = 0.2, attack = 0.002, glide = 0, dest = bus } = {}) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (glide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * glide), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /* ---------- 开机和弦 ---------- */

  function chime() {
    if (!ctx || ctx.state !== 'running' || settings.muted) return;
    const t = ctx.currentTime + 0.05;
    // 温暖的大三和弦（F#），叠泛音 + 轻微失谐 = 老电脑开机那一声「当——」
    const notes = [92.5, 138.59, 185.0, 233.08, 277.18, 369.99, 466.16];
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(5200, t);
    lp.frequency.exponentialRampToValueAtTime(900, t + 4.2);
    lp.Q.value = 0.4;
    const out = ctx.createGain();
    out.gain.value = 0.55;
    lp.connect(out);
    out.connect(bus);
    out.connect(reverb);
    notes.forEach((f, i) => {
      [1, 2, 3, 4.01].forEach((h, k) => {
        [-2.5, 2.5].forEach(cents => {
          const o = ctx.createOscillator();
          o.type = 'sine';
          o.frequency.value = f * h * Math.pow(2, cents / 1200);
          const g = ctx.createGain();
          const amp = (0.06 / (k + 1) ** 1.4) * (i < 2 ? 1.25 : 1);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(amp, t + 0.012 + i * 0.004);
          g.gain.exponentialRampToValueAtTime(amp * 0.45, t + 0.5);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 4.6 - k * 0.6);
          o.connect(g); g.connect(lp);
          o.start(t);
          o.stop(t + 4.8);
        });
      });
    });
  }

  /* ---------- 打字机键声 ---------- */

  function key(name) {
    if (!ready('typing')) return;
    const now = ctx.currentTime;
    if (now - lastKeyAt < 0.018) return;
    lastKeyAt = now;
    const t = now + 0.001;
    if (name === 'Enter') {
      // 回车：重一点的「咔—嗒」+ 低频托底
      noise(t, 0.05, { freq: rnd(1400, 1700), q: 1.2, gain: 0.42 });
      tone(t, rnd(110, 130), 0.09, { gain: 0.32, glide: 0.6 });
      noise(t + 0.07, 0.035, { freq: rnd(2600, 3000), q: 2, gain: 0.22 });
      tone(t + 0.07, 3600, 0.012, { type: 'triangle', gain: 0.06 });
    } else if (name === ' ') {
      // 空格：宽、闷、带点回弹
      noise(t, 0.06, { freq: rnd(800, 1000), q: 0.8, gain: 0.34 });
      tone(t, rnd(140, 165), 0.07, { gain: 0.24, glide: 0.7 });
      noise(t + 0.045, 0.03, { freq: 2200, q: 2, gain: 0.1 });
    } else if (name === 'Backspace' || name === 'Delete') {
      // 退格：细、高、往下滑
      noise(t, 0.025, { freq: rnd(3800, 4400), q: 3, gain: 0.22 });
      tone(t, rnd(2200, 2500), 0.03, { type: 'triangle', gain: 0.07, glide: 0.6 });
    } else if (name === 'Tab') {
      noise(t, 0.04, { freq: 1600, q: 1, gain: 0.3 });
      tone(t, 200, 0.05, { gain: 0.15 });
    } else {
      // 普通键：每一下音高、音色都略不同，听起来才像真的在敲
      noise(t, rnd(0.022, 0.034), { freq: rnd(2000, 3300), q: rnd(1.2, 2.4), gain: rnd(0.2, 0.3) });
      tone(t, rnd(3400, 4600), 0.011, { type: 'triangle', gain: rnd(0.04, 0.07) });
      tone(t, rnd(180, 240), 0.03, { gain: 0.08 });
    }
  }

  /* ---------- 界面音效 ---------- */

  const effects = {
    click() {
      const t = ctx.currentTime;
      tone(t, 1900, 0.012, { type: 'square', gain: 0.05 });
      noise(t, 0.015, { freq: 3500, q: 2, gain: 0.12 });
      noise(t + 0.045, 0.012, { freq: 4200, q: 2, gain: 0.06 });
    },
    menu() {
      const t = ctx.currentTime;
      noise(t, 0.012, { freq: 3000, q: 3, gain: 0.08 });
    },
    toggle() {
      const t = ctx.currentTime;
      tone(t, 1200, 0.02, { type: 'square', gain: 0.04 });
      tone(t + 0.03, 1600, 0.02, { type: 'square', gain: 0.04 });
    },
    disk() {
      // 软盘：马达嗡嗡 + 磁头步进的哒哒声
      const t = ctx.currentTime;
      const hum = ctx.createOscillator();
      hum.type = 'sawtooth';
      hum.frequency.value = 58;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 260;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.05, t + 0.08);
      g.gain.setValueAtTime(0.05, t + 0.55);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
      hum.connect(lp); lp.connect(g); g.connect(bus);
      hum.start(t); hum.stop(t + 0.85);
      let at = t + 0.06;
      const steps = 7 + Math.floor(Math.random() * 5);
      for (let i = 0; i < steps; i++) {
        noise(at, 0.018, { type: 'lowpass', freq: rnd(900, 1500), q: 4, gain: rnd(0.25, 0.4) });
        tone(at, rnd(320, 420), 0.015, { type: 'square', gain: 0.03 });
        at += rnd(0.03, 0.07);
      }
    },
    trash() {
      // 揉纸 + 「哗」地倒进去
      const t = ctx.currentTime;
      for (let i = 0; i < 16; i++) {
        noise(t + rnd(0, 0.35), rnd(0.02, 0.06), { type: 'highpass', freq: rnd(1500, 5000), q: 0.7, gain: rnd(0.08, 0.22) });
      }
      noise(t + 0.35, 0.35, { type: 'bandpass', freq: 900, q: 0.5, gain: 0.12, attack: 0.08 });
    },
    beep() {
      // 经典系统提示音：一声方波「嘟」
      const t = ctx.currentTime;
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = 740;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2600;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.005);
      g.gain.setValueAtTime(0.12, t + 0.13);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      o.connect(lp); lp.connect(g); g.connect(bus);
      o.start(t); o.stop(t + 0.22);
    },
    success() {
      const t = ctx.currentTime;
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(t + i * 0.07, f, 0.22, { type: 'triangle', gain: 0.1 }));
    },
    error() {
      const t = ctx.currentTime;
      tone(t, 330, 0.16, { type: 'square', gain: 0.06 });
      tone(t + 0.17, 220, 0.26, { type: 'square', gain: 0.06 });
    },
    zoom() {
      const t = ctx.currentTime;
      tone(t, 380, 0.16, { type: 'triangle', gain: 0.06, glide: 2.6 });
    },
    shutter() {
      // 照片放进笔记：相机快门「咔嚓」
      const t = ctx.currentTime;
      noise(t, 0.03, { freq: 2500, q: 1, gain: 0.3 });
      noise(t + 0.07, 0.05, { freq: 1800, q: 1, gain: 0.25 });
    },
  };

  function play(name) {
    if (!ready('ui') || !effects[name]) return;
    try { effects[name](); } catch { /* 声音失败不影响使用 */ }
  }

  window.NJSound = {
    unlock,
    chime,
    key,
    play,
    get state() { return ctx ? ctx.state : 'none'; },
    get settings() { return { ...settings }; },
    set(patch) { Object.assign(settings, patch); applyGain(); save(); },
    toggleMute() { settings.muted = !settings.muted; applyGain(); save(); return settings.muted; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    ensure,
  };
})();
