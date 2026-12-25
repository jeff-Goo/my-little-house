// Fire & Ice Duo: level data, the 60 Hz core, the solo partner and two clients over a real local relay.
// node tools/fire-ice-test.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { createRelayServer } from '../server/relay.mjs';

const source = f => readFileSync(new URL(`../arcade/games/fire-ice/${f}`, import.meta.url), 'utf8');
const FILES = ['course.js', 'physics.js', 'partner.js', 'net-duo.js'];
for (const f of FILES) vm.runInThisContext(source(f), { filename: f });
const { FireIceCourse: Course, FireIcePhysics: Ph, FireIcePartner: Partner, FireIceNet: Net } = globalThis;
const LEVELS = Course.LEVELS;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const still = () => ({ left: false, right: false, jump: false, use: false });
const seeded = seed => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const report = [];
const plain = v => JSON.parse(JSON.stringify(v));

test('12 chapters, four themes, medals, unlock order', () => {
  assert.equal(LEVELS.length, 12);
  assert.equal(new Set(LEVELS.map(l => l.name)).size, 12);
  assert.equal(new Set(LEVELS.map(l => JSON.stringify([l.blocks, l.pools, l.gates]))).size, 12);
  LEVELS.forEach((l, i) => {
    assert.equal(l.theme, Course.THEMES[Math.floor(i / 3)].id);
    assert.equal(l.par, Math.round(l.time * 1.35 * 10) / 10);
  });
  const done = [];
  assert.deepEqual(LEVELS.map((_, i) => Course.unlocked(done, i)).filter(Boolean).length, 1);
  done[0] = 'B'; assert.ok(Course.unlocked(done, 1) && !Course.unlocked(done, 2));
  assert.ok(!Course.unlocked([undefined, 'B'], 2), "a theme's last chapter needs both earlier ones");
  assert.ok(Course.unlocked(['B', 'B'], 2));
  assert.equal(Course.score(['S', 'A', 'B', null]), 6);
});

test('every switch drives something, every driven thing has a switch, spawns and doors are clear', () => {
  LEVELS.forEach((l, i) => {
    const at = `chapter ${i + 1}`;
    const sources = new Set([...(l.plates || []).map(p => p[2]), ...(l.levers || []).map(p => p[2]), ...(l.detectors || []).map(d => d[2])]);
    const exprs = [...(l.gates || []).map(g => g[3]), ...(l.lifts || []).map(x => x[4]), ...(l.fans || []).map(f => f[4] || ''),
      ...(l.emitters || []).map(e => e[3] || '')];
    const used = new Set(exprs.join('').replaceAll('!', ''));
    for (const ch of sources) assert.ok(used.has(ch), `${at}: switch ${ch} drives nothing`);
    for (const ch of used) assert.ok(sources.has(ch), `${at}: nothing drives ${ch}`);
    for (const g of l.gates || []) assert.ok(g[3].length, `${at}: gate without a driver`);
    const s = Ph.create(l, i);
    for (const el of Ph.ELEMENTS) for (const [x, floor] of [l[el], l.exits[el]]) {
      const cell = { x: x + 0.1, y: floor - 0.95, w: 0.8, h: 0.9 };
      assert.equal(Ph.solidsNear(s, cell).length, 0, `${at}: ${el} at ${x},${floor} is blocked`);
      assert.ok(Ph.solidsNear(s, { x: x + 0.2, y: floor + 0.05, w: 0.6, h: 0.1 }).length, `${at}: nothing under ${x},${floor}`);
    }
    for (const el of Ph.ELEMENTS) assert.equal(Ph.deadly(s, s.players[el]), null, at);
  });
});

// `shift` moves every command start and every automatic takeoff by that many frames.
for (const shift of [0, -4, 4]) test(`12/12 solutions, inputs shifted ${shift} frames: all gems, no death, both out`, () => {
  LEVELS.forEach((l, i) => {
    const { state: s, pilot } = Ph.solve(l, { shift });
    const at = `chapter ${i + 1} (command ${pilot.index()} ${JSON.stringify(pilot.command())})`;
    assert.equal(s.dead, null, at);
    assert.ok(s.won, at);
    assert.equal(Ph.collected(s), s.gems.length, at);
    assert.ok(s.gems.length >= 2, at);
    if (!shift) {
      assert.ok(Math.abs(s.time - l.time) < 0.02, `${at}: listed ${l.time}, ran ${s.time.toFixed(2)}`);
      assert.equal(Ph.medal(s, l.par), 'S', at);
      report[i] = `${String(i + 1).padStart(2)} ${l.name}  solution ${s.time.toFixed(2)}s  par ${l.par}s`;
    }
  });
});

test('60 s of seeded input per chapter gives identical hashes in two separate engines', () => {
  const other = vm.createContext({});
  for (const f of ['course.js', 'physics.js']) vm.runInContext(source(f), other);
  const run = (Engine, levels) => levels.map((l, i) => {
    const rng = seeded(100 + i), trace = [];
    let s = Engine.create(l, i), keys = { fire: still(), ice: still() };
    for (let tick = 1; tick <= 3600; tick++) {
      if (tick % 20 === 1) keys = Object.fromEntries(Ph.ELEMENTS.map(el => [el,
        { left: rng() < 0.3, right: rng() < 0.5, jump: rng() < 0.3, use: rng() < 0.2 }]));
      Engine.step(s, keys);
      if (tick % 60 === 0) trace.push(Engine.hash(s));
      if (s.dead || s.won) s = Engine.create(l, i);
    }
    return trace.join();
  });
  assert.equal(run(Ph, LEVELS).join('\n'), run(other.FireIcePhysics, other.FireIceCourse.LEVELS).join('\n'));
});

const room = extra => ({ fire: [3, 15], ice: [2, 15], exits: { fire: [26, 15], ice: [27, 15] }, ...extra });
function walkAway(level, seconds = 6, to = 20) {
  const s = Ph.create(level), partner = Partner.create('fire');
  for (let i = 0; i < seconds * 60; i++) {
    Ph.step(s, partner.inputs(s, { right: s.players.fire.x < to }));
    assert.equal(s.dead, null, 'the follower died');
  }
  return { s, partner };
}

test('solo partner: follows, holds, stops before lethal tiles and never works a mechanism', () => {
  const flat = walkAway(room({}));
  assert.ok(flat.s.players.fire.x - flat.s.players.ice.x < 2.5, 'follows on flat ground');

  const lava = walkAway(room({ pools: [['L', 8, 7]] }));
  assert.ok(lava.s.players.fire.x > 18, 'fire walks its lava');
  assert.ok(lava.s.players.ice.x + lava.s.players.ice.w <= 8.05, `ice stops at the edge (${lava.s.players.ice.x})`);
  const wet = Ph.create(room({ pools: [['W', 8, 7]] })), leader = Partner.create('ice');
  for (let i = 0; i < 360; i++) Ph.step(wet, leader.inputs(wet, { right: wet.players.ice.x < 20 }));
  assert.equal(wet.dead, null);
  assert.ok(wet.players.fire.x + wet.players.fire.w <= 8.05, 'fire stops before water');

  const plate = walkAway(room({ plates: [[8, 15, 'A']], gates: [[22, 12, 3, 'A']] }));
  assert.ok(!plate.s.plates[0].down && plate.s.gates[0].open === 0, 'never stands on a plate for you');
  const crate = walkAway(room({ fire: [12, 15], crates: [[8, 15]] }));
  assert.equal(crate.s.crates[0].x, 8, 'never pushes a crate for you');

  const s = Ph.create(room({})), held = Partner.create('fire');
  assert.equal(held.toggle(), 'hold');
  for (let i = 0; i < 180; i++) Ph.step(s, held.inputs(s, { right: true }));
  assert.ok(Math.abs(s.players.ice.x - 2.15) < 1e-6, 'hold stays put');
  assert.equal(held.swap(), 'ice');
});

test('solo partner in all 12 chapters: the leader alone never finishes and the follower stays alive', () => {
  LEVELS.forEach((l, i) => {
    for (const lead of Ph.ELEMENTS) {
      const s = Ph.create(l, i), partner = Partner.create(lead), drive = Ph.pilot(l.solution);
      for (let t = 0; t < 25 * 60 && !s.won && !s.dead; t++) {
        const cmd = drive.command();
        if (cmd && cmd[0] !== 'wait' && cmd[1] !== lead) { drive.skip(); continue; }
        const keys = drive(s)[lead], inputs = partner.inputs(s, keys), follower = lead === 'fire' ? 'ice' : 'fire';
        assert.equal(inputs[follower].use, false);
        Ph.step(s, inputs);
        assert.notEqual(s.dead?.el, follower, `chapter ${i + 1}: follower ${follower} died at ${s.time.toFixed(1)}s`);
      }
      assert.ok(!s.won, `chapter ${i + 1}: solved by following`);
    }
  });
});

// ---------------------------------------------------------------- art, sound and the page, without a browser
const PAGE = ['course.js', 'physics.js', 'partner.js', 'net-duo.js', 'audio.js', 'characters.js', 'render.js', 'ui.js', 'main.js'];

// A 2D context that accepts everything and remembers any use of the two slow properties.
function fakeContext(log) {
  const made = {};
  return new Proxy({}, {
    get: (store, key) => (key in store ? store[key] : (made[key] ??= () => {
      log.calls = (log.calls || 0) + 1;
      return key === 'measureText' ? { width: 60 } : key.startsWith('create') ? { addColorStop() {} } : undefined;
    })),
    set: (store, key, value) => {
      if (key === 'shadowBlur' || key === 'filter') log.slow = key;
      store[key] = value;
      return true;
    },
  });
}
function fakePage({ protocol = 'http:' } = {}) {
  const log = {}, sent = [], listeners = {}, fetched = [], audios = [], byId = new Map(), store = new Map(), sources = [];
  let now = 0, frame = null;
  const element = tag => ({
    tag, children: [], listeners: {}, style: {}, hidden: false, className: '', value: '', width: 0, height: 0, clientWidth: 960,
    _text: '',
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); },
    set textContent(v) { this._text = String(v); this.children.length = 0; },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    fire(type, extra = {}) {
      const event = { target: this, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...extra };
      for (const fn of this.listeners[type] || []) fn(event);
      return event;
    },
    appendChild(child) { this.children.push(child); return child; },
    getContext: () => fakeContext(log), focus() {}, blur() {},
  });
  const document = { createElement: element, getElementById: id => { if (!byId.has(id)) byId.set(id, element('div')); return byId.get(id); } };
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = () => ({ gain: param(), frequency: param(), playbackRate: param(), connect() {}, disconnect() {}, start() { sources.push(this); }, stop() {} });
  class FakeAudioContext {
    constructor() { this.state = 'running'; this.currentTime = 0; this.sampleRate = 8000; this.destination = {}; }
    createGain() { return node(); }
    createOscillator() { return node(); }
    createBufferSource() { return node(); }
    createBiquadFilter() { return node(); }
    createBuffer(channels, length) { const data = new Float32Array(length); return { getChannelData: () => data }; }
    decodeAudioData(data, ok) { ok({ duration: 2 }); }
  }
  const parent = { postMessage: m => sent.push(m) };
  const window = {
    parent, devicePixelRatio: 2, matchMedia: () => ({ matches: false }), requestAnimationFrame: fn => { frame = fn; },
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
  };
  const context = vm.createContext({
    window, document, performance: { now: () => now }, location: { protocol }, AudioContext: FakeAudioContext,
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    fetch: async url => { fetched.push(url); return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; },
    Audio: class { constructor(src) { audios.push(src); this.paused = true; } play() { return Promise.resolve(); } pause() {} },
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    setTimeout: (fn, ms) => (ms <= 20 ? setImmediate(fn) : 0), clearTimeout() {},
  });
  for (const f of PAGE) vm.runInContext(source(f), context, { filename: f });
  const key = (type, code, extra = {}) => {
    const event = { code, key: code, target: window, prevented: false, preventDefault() { this.prevented = true; }, ...extra };
    for (const fn of listeners[type] || []) fn(event);
    return event;
  };
  return {
    log, sent, fetched, audios, sources, store, context, key, $: id => document.getElementById(id), parent,
    message: data => { for (const fn of listeners.message || []) fn({ source: parent, data }); },
    run(frames) { for (let i = 0; i < frames; i++) { now += 1000 / 60; frame(now); } },
    find(root, test_) { if (test_(root)) return root; for (const c of root.children) { const hit = this.find(c, test_); if (hit) return hit; } return null; },
  };
}

test('audio: ten staged recordings through Web Audio, no media elements over http, file: falls back', async () => {
  const sfx = readdirSync(new URL('../arcade/games/fire-ice/sfx/', import.meta.url)).filter(f => f.endsWith('.m4a')).sort();
  assert.equal(sfx.length, 10);
  const page = fakePage(), A = page.context.FireIceAudio;
  assert.equal(page.audios.length, 0);
  assert.equal(page.fetched.length, 0, 'nothing downloads before a gesture');
  page.key('keydown', 'KeyM'); page.key('keydown', 'KeyM');
  A.unlock();
  for (let i = 0; i < 60 && A.stats().decoded < 10; i++) await sleep(5);
  assert.deepEqual(page.fetched.slice().sort(), sfx.map(f => './sfx/' + f));
  assert.equal(A.stats().decoded, 10);
  for (const name of A.NAMES) if (name !== 'temple-ambience') assert.ok(A.play(name, 1, 1e12), name);
  for (const name of A.SYNTH) assert.ok(A.play(name, 1, 2e12), name);
  for (const m of ['S', 'A', 'B']) assert.ok(A.SYNTH.includes('sting-' + m));
  A.bed('lift', true); A.bed('fan', true); A.quiet();
  assert.equal(A.setMuted(true), true);
  assert.equal(A.play('jump', 1, 3e12), false);
  assert.equal(page.audios.length, 0, 'no new Audio() on the http path');
  assert.equal((source('audio.js').match(/globalThis\.fetch\(/g) || []).length, 1);

  const offline = fakePage({ protocol: 'file:' }), B = offline.context.FireIceAudio;
  B.unlock();
  assert.ok(B.play('jump'));
  assert.ok(B.play('plate'), 'synthesised sounds still work');
  assert.equal(offline.fetched.length, 0);
  assert.ok(offline.audios.includes('./sfx/jump.m4a'));
});

test('render: every chapter draws with mechanisms moving, no shadowBlur or filter, at most 250 particles', () => {
  for (const f of ['render.js', 'characters.js']) assert.doesNotMatch(source(f), /shadowBlur|\.filter\s*=/, f);
  assert.doesNotMatch(source('index.html'), /backdrop-filter|[^-\w]filter:/);
  const page = fakePage(), R = page.context.FireIceRender, engine = page.context.FireIcePhysics;
  const canvas = page.$('smoke');
  const renderer = R.create(canvas, { createCanvas: () => page.context.document.createElement('canvas'), now: () => 0 });
  renderer.resize(1280, 2);
  assert.equal(canvas.width, 2560);
  const cues = new Set();
  page.context.FireIceCourse.LEVELS.forEach((level, i) => {
    const s = engine.create(level, i), drive = engine.pilot(level.solution);
    while (!s.won && s.tick < 6000) {
      engine.step(s, drive(s));
      if (s.tick % 3 === 0) for (const c of renderer.draw(s, 0.05, { pings: [{ id: 1, text: '踩这里！', x: 4, y: 4 }], bubbles: [{ el: 'fire', text: '嗨' }], marker: 'ice' }).cues) cues.add(c.name);
      assert.ok(renderer.stats().particles <= 250);
    }
    assert.ok(s.won, 'drawing never changes the simulation');
    renderer.draw(s, 0.05);
  });
  for (let i = 0; i < 600; i++) renderer.chars.spawn('spark', 0, 0, 0, 0, 1, 1, '#fff');
  assert.equal(renderer.chars.count(), 250);
  for (const name of ['jump', 'land', 'step', 'gem', 'plate', 'lever', 'mirror', 'gate', 'lock', 'portal', 'door', 'freeze', 'melt', 'scrape'])
    assert.ok(cues.has(name), `never heard ${name}`);
  assert.ok(page.log.calls > 10000);
  assert.equal(page.log.slow, undefined);
});

test('page: map → chapter → play → result → map, chat swallows a held T, scores are posted', () => {
  const page = fakePage(), debug = () => page.context.window.FireIceDebug;
  const game = () => page.sent.filter(m => m.type !== 'table_send');
  assert.deepEqual(plain(game()), [{ v: 1, type: 'ready', game: 'fire-ice' }]);
  assert.equal(debug().screen(), 'map');
  const button = (root, text) => page.find(root, n => n.tag === 'button' && n.textContent.includes(text));
  assert.ok(button(page.$('map'), '本地双人') && button(page.$('map'), '单人切换') && button(page.$('map'), '联机协作'));
  assert.ok(button(page.$('map'), '藤蔓石闸').disabled, 'locked at first');
  assert.ok(page.$('map').textContent.includes('火宝') && page.$('map').textContent.includes('机关'), 'the keys are under the map');
  // The big button, and Enter, go straight into the next chapter.
  for (const enter of [() => button(page.$('map'), '进入神庙').fire('click'), () => page.key('keydown', 'Enter')]) {
    enter(); page.run(2);
    assert.deepEqual([debug().screen(), debug().state().index], ['play', 0]);
    page.key('keydown', 'Escape'); page.run(2);
    assert.equal(debug().screen(), 'map');
  }
  button(page.$('map'), '初燃之门').fire('click');
  page.run(2);
  assert.equal(debug().screen(), 'play');
  assert.equal(page.$('map').hidden, true);
  page.key('keydown', 'KeyD'); page.run(30); page.key('keyup', 'KeyD');
  assert.ok(debug().state().players.fire.x > 2.5);

  // Finish chapter 1 by driving the live state with its solution.
  const engine = page.context.FireIcePhysics, level = page.context.FireIceCourse.LEVELS[0];
  debug().load(0);
  const s = engine.create(level), drive = engine.pilot(level.solution);
  page.run(1);
  const live = debug().state();
  while (!s.won) engine.step(s, drive(s));
  Object.assign(live.players.fire, s.players.fire); Object.assign(live.players.ice, s.players.ice);
  live.gems.forEach(g => { g.taken = true; });
  page.run(140);
  assert.ok(live.won);
  assert.equal(page.$('panel').hidden, false);
  assert.match(page.$('panel').textContent, /过关.*S/);
  assert.deepEqual(plain(game().at(-1)), { v: 1, type: 'score', game: 'fire-ice', value: 3 });
  assert.equal(JSON.parse(page.store.get('arcade.fire-ice.progress')).medals[0], 'S');
  button(page.$('panel'), '章节地图').fire('click');
  page.run(2);
  assert.equal(debug().screen(), 'map');
  assert.ok(!button(page.$('map'), '藤蔓石闸').disabled, 'the next chapter opened');

  // Online: the T that opens the chat must not type into it.
  const context = { online: true, isHost: false, hostId: 'h', clockOffset: 0, self: { peerId: 'g' }, peers: [{ peerId: 'h', name: '房主' }] };
  page.message({ v: 1, type: 'init', game: 'fire-ice', muted: false, reducedMotion: true, net: context });
  page.run(2);
  assert.equal(debug().choice(), 'online');
  const host = payload => page.message({ v: 1, type: 'table_recv', msg: { game: 'fire-ice', from: 'h', isHost: true, name: '房主', payload } });
  host({ k: 'start', seq: 1, r: 'r1', level: 0, role: 'fire', guest: 'g', startAt: 0 });
  page.run(2);
  assert.equal(debug().screen(), 'play');
  const opened = page.key('keydown', 'KeyT');
  assert.ok(opened.prevented && !page.$('chat').hidden);
  assert.ok(page.$('say').fire('keydown', { code: 'KeyT', key: 't', repeat: true }).prevented, 'a held T is swallowed');
  assert.ok(page.$('say').fire('beforeinput', { data: 't' }).prevented);
  page.key('keyup', 'KeyT');
  assert.ok(!page.$('say').fire('keydown', { code: 'KeyT', key: 't' }).prevented, 'a new T types');
  page.key('keydown', 'Escape');
  assert.ok(page.$('chat').hidden);
  page.key('keydown', 'Escape'); page.run(2);
  assert.match(page.$('panel').textContent, /离开这一局/);
  page.key('keydown', 'Escape');
  assert.deepEqual(plain(game().at(-1)), { v: 1, type: 'exit', game: 'fire-ice' });
});

// ---------------------------------------------------------------- two clients over a real relay
async function until(pred, label, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (pred()) return;
  throw new Error('Timed out waiting for ' + label);
}

async function table(seed) {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 });
  const { port } = await relay.start();
  const all = [], lag = seeded(seed);
  let hosting = null;

  async function join(name) {
    const skew = all.length * 7000;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise((ok, fail) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', fail, { once: true }); });
    const send = o => ws.send(JSON.stringify({ v: 1, ...o }));
    const c = { name, ws, skew, id: null, alive: true, sent: [], events: [], control: [] };
    let due = 0;
    ws.addEventListener('message', e => {
      const m = JSON.parse(String(e.data));
      if (m.type !== 'table_msg') return c.control.push(m);
      // 80–150 ms of extra, in-order latency.
      due = Math.max(due, Date.now() + 80 + lag() * 70);
      setTimeout(() => { if (c.alive) c.net.receive({ v: 1, type: 'table_recv', msg: m }); }, due - Date.now());
    });
    const wait = async type => { await until(() => c.control.some(m => m.type === type), type); return c.control.find(m => m.type === type); };
    if (!all.length) {
      send({ type: 'create_room', name, shirt: '#2266ff' });
      hosting = await wait('room_created');
      c.id = hosting.peerId;
    } else {
      send({ type: 'knock', roomId: hosting.roomId, inviteCode: hosting.inviteCode, name, shirt: '#2266ff' });
      const host = all[0];
      await until(() => host.control.some(m => m.type === 'knock_request' && m.name === name), 'knock');
      host.ws.send(JSON.stringify({ v: 1, type: 'admit', knockId: host.control.find(m => m.type === 'knock_request' && m.name === name).knockId }));
      c.id = (await wait('welcome')).peerId;
    }
    all.push(c);
    c.net = Net.create({ now: () => Date.now() + skew, onEvent: (event, data) => c.events.push({ event, data }),
      post: m => {
        if (m.type !== 'table_send' || !c.alive) return;
        c.sent.push({ at: Date.now(), payload: m.payload });
        send({ type: 'table_msg', game: m.game, payload: m.payload, ...(m.to && { to: m.to }) });
      } });
    send({ type: 'table_enter', game: 'fire-ice' });
    c.net.receive({ v: 1, type: 'init', game: 'fire-ice', net: context(c) });
    refresh();
    return c;
  }
  const context = c => ({ online: true, isHost: c === all[0], hostId: all[0].id, clockOffset: -c.skew,
    self: { peerId: c.id, name: c.name, shirt: '#2266ff' },
    peers: all.filter(o => o !== c && o.alive).map(o => ({ peerId: o.id, name: o.name, shirt: '#2266ff', isHost: o === all[0] })) });
  const refresh = () => { for (const c of all) if (c.alive) c.net.receive({ v: 1, type: 'net_ctx', net: context(c) }); };
  function drop(c) {
    c.alive = false;
    c.net.dispose();
    c.ws.close();
    refresh();
  }
  async function close() {
    for (const c of all) if (c.alive) { c.alive = false; c.net.dispose(); c.ws.close(); }
    await relay.close();
  }
  return { join, drop, close };
}

function assertTraffic(c) {
  assert.ok(c.sent.length, c.name);
  for (const { payload } of c.sent) assert.ok(Buffer.byteLength(JSON.stringify(payload)) < 1024, `${c.name}: ${payload.k} too big`);
  for (let i = 0; i + Net.SEND_MAX < c.sent.length; i++)
    assert.ok(c.sent[i + Net.SEND_MAX].at - c.sent[i].at >= 2000, `${c.name} sent too fast`);
}

// Each client plays only its own half of the solution; it moves past the partner's steps once they are done.
function player(c, other, level) {
  c.drive = Ph.pilot(level.solution);
  let since = null;
  c.input = s => {
    const role = c.net.view().role, cmd = c.drive.command();
    if (!cmd) return still();
    if (cmd[0] !== 'wait' && cmd[1] !== role) {
      if (other.drive.index() > c.drive.index()) {
        since ??= Date.now();
        if (Date.now() - since > 450) { c.drive.skip(); since = null; }
      }
      return still();
    }
    return c.drive(s)[role];
  };
}

async function duo(chapter, { seed, hostRole = 'fire' }, body) {
  const t = await table(seed);
  let frames = null;
  try {
    const host = await t.join('房主'), guest = await t.join('客人');
    await until(() => host.net.view().hasPartner && guest.net.view().hasPartner, 'the lobby');
    assert.equal(guest.net.start(), false, 'only the host starts');
    assert.ok(host.net.select(chapter));
    assert.ok(host.net.choose(hostRole));
    await until(() => guest.net.view().level === chapter && guest.net.view().role !== hostRole, 'roles');
    player(host, guest, LEVELS[chapter]);
    player(guest, host, LEVELS[chapter]);
    assert.ok(host.net.start());
    await until(() => guest.net.view().phase === 'play', 'the start');
    frames = setInterval(() => { for (const c of [host, guest]) if (c.alive) c.net.update(c.input); }, 16);
    await body({ t, host, guest });
    assertTraffic(host);
    assertTraffic(guest);
  } finally {
    clearInterval(frames);
    await t.close();
  }
}
const where = c => `${c.name} command ${c.drive.index()} ${JSON.stringify(c.drive.command())} phase ${c.net.view().phase} `
  + JSON.stringify(Ph.ELEMENTS.map(el => { const p = c.net.state().players[el]; return [el, +p.x.toFixed(2), +(p.y + p.h).toFixed(2)]; }));

async function finishOnline(chapter, options) {
  await duo(chapter, options, async ({ host, guest }) => {
    const done = () => host.net.view().phase === 'done' && guest.net.view().phase === 'done';
    try { await until(done, 'the result', 70000); } catch (error) { throw new Error(`${error.message}\n${where(host)}\n${where(guest)}`); }
    assert.ok(!host.events.concat(guest.events).some(e => e.event === 'dead'), 'no deaths');
    assert.deepEqual(guest.net.view().result, host.net.view().result);
    assert.equal(host.net.view().result.gems, LEVELS[chapter].gems.length, 'all gems');
    assert.ok(host.net.chat('好耶！'.repeat(40)));
    await until(() => guest.events.some(e => e.event === 'chat'), 'chat');
    assert.ok(Array.from(guest.events.find(e => e.event === 'chat').data.text).length <= 48);
  });
}

test('online over a real relay with latency: chapters 1, 6 and 12', { concurrency: true }, async t => {
  await Promise.all([
    t.test('chapter 1', () => finishOnline(0, { seed: 11 })),
    t.test('chapter 6, host plays fire', () => finishOnline(5, { seed: 22 })),
    t.test('chapter 12', () => finishOnline(11, { seed: 33 })),
  ]);
});

test('online: ping, shared death and restart, lost partner → pause → solo fallback', { concurrency: true }, async t => {
  const fallback = keep => duo(0, { seed: keep === 'host' ? 44 : 55 }, async ({ t: room, host, guest }) => {
    const stay = keep === 'host' ? host : guest, leave = keep === 'host' ? guest : host;
    await until(() => host.drive.index() >= 2 && guest.drive.index() >= 2, 'some progress', 20000);
    assert.ok(guest.net.ping(2));
    await until(() => host.events.some(e => e.event === 'ping' && e.data.id === 2), 'ping');

    // The guest's own character dies: both see it, and the host starts the chapter again.
    const starts = c => c.events.filter(e => e.event === 'start').length;
    guest.net.state().players[guest.net.view().role].y = 30;
    await until(() => host.events.some(e => e.event === 'dead'), 'the death reaches the host');
    player(host, guest, LEVELS[0]);
    player(guest, host, LEVELS[0]);
    await until(() => starts(host) === 2 && starts(guest) === 2 && !guest.net.view().dead, 'the restart');
    await until(() => host.drive.index() >= 3 && guest.drive.index() >= 3, 'progress again', 20000);

    room.drop(leave);
    await until(() => stay.net.view().phase === 'paused', 'pause');
    const kept = stay.net.state(), tick = kept.tick;
    await sleep(500);
    assert.equal(stay.net.state().tick, tick, 'time stands still while paused');
    const solo = stay.net.continueSolo();
    assert.equal(solo.state, kept, 'the room stays as it was');
    assert.equal(solo.role, keep === 'host' ? 'fire' : 'ice');
    assert.equal(stay.net.view().mode, 'solo');
  });
  // The offer itself appears after the full 12 s.
  const offer = () => duo(0, { seed: 66 }, async ({ t: room, host, guest }) => {
    await until(() => host.drive.index() >= 3, 'progress', 20000);
    room.drop(guest);
    const from = Date.now();
    await until(() => host.net.view().phase === 'offer', 'the offer', 15000);
    assert.ok(Date.now() - from >= 11500);
    const { state: s, role } = host.net.continueSolo();
    assert.equal(role, 'fire');
    // One player finishes from exactly here, driving both.
    const drive = host.drive;
    s.remote = {};
    while (!s.won && !s.dead && s.tick < 3600) Ph.step(s, drive(s));
    assert.ok(s.won, `finished alone (command ${drive.index()}, ${s.dead?.why})`);
  });
  await Promise.all([
    t.test('guest leaves', () => fallback('host')),
    t.test('host leaves', () => fallback('guest')),
    t.test('12 s offer, then finish alone', offer),
  ]);
});

process.on('exit', () => { if (report.length) console.log('\n' + report.join('\n')); });
