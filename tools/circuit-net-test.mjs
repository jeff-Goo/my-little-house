// Node only: HAPPY RACE online — a lossy miniature relay, the real relay's rate limit, and the lobby / HUD /
// settings pages on a small stand-in DOM.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRelayServer } from '../server/relay.mjs';

const read = f => fs.readFileSync(new URL('../arcade/' + f, import.meta.url), 'utf8');
const DIR = 'games/sunset-circuit/';
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('  ✓ ' + name); };
const plain = v => JSON.parse(JSON.stringify(v));

const proto = vm.createContext({ URL });
vm.runInContext(read('net-protocol.js'), proto);
const G = vm.createContext({ console, performance });
for (const f of ['tracks.js', 'sim.js', 'net-race.js']) vm.runInContext(read(DIR + f), G, { filename: f });
const { CircuitCore: C, CircuitNet: N } = G;

// A relay in miniature: per sender in order, 80 ± 40 ms, 2 % loss, 40 table messages per 2 s.
function world(seed = 5) {
  let clock = 100, state = seed;
  const rnd = () => (state = state * 48271 % 2147483647) / 2147483647;
  const peers = new Map(), wire = [], stats = { sent: 0, limited: 0, lost: 0, largest: 0, payload: 0, bad: 0, kinds: {} };
  function add(id, name, isHost = false, setup = {}) {
    const p = { id, name, isHost, alive: true, last: 0, stamps: [], race: null, started: [], results: null, lostHost: false, goAt: null,
      seen: [], spectator: false, drive: true };
    p.net = N.create({
      now: () => clock + (setup.skew || 0),
      post: (payload, to) => {
        const message = { v: 1, type: 'table_msg', game: 'sunset-circuit', ...(to && { to }), payload };
        const text = JSON.stringify(message);
        stats.sent++;
        stats.kinds[payload.k] = (stats.kinds[payload.k] || 0) + 1;
        stats.largest = Math.max(stats.largest, Buffer.byteLength(text));
        stats.payload = Math.max(stats.payload, JSON.stringify(payload).length);
        if (!/^[A-Za-z0-9_-]*$/.test(payload.d) || !proto.houseNetProtocol.validateClientMessage(JSON.parse(text)).ok) stats.bad++;
        const at = p.last = Math.max(p.last, clock + .04 + rnd() * .08);
        wire.push({ at, from: p, to: to || null, payload: plain(payload) });
      },
      on: {
        start: (race, info) => { p.race = race; p.spectator = info.spectator; p.started.push(race); p.results = null; p.goAt = null; },
        results: table => { p.results = plain(table); },
        back: () => { p.race = null; },
        hostLost: () => { p.lostHost = true; },
      },
    });
    peers.set(id, p);
    return p;
  }
  const context = () => {
    const live = [...peers.values()].filter(p => !p.gone);
    for (const p of live) p.net.setContext({ online: true, isHost: p.isHost, hostId: 'peer-host', self: { peerId: p.id, name: p.name },
      peers: live.filter(q => q !== p).map(q => ({ peerId: q.id, name: q.name, isHost: q.isHost })) });
  };
  function deliver() {
    wire.sort((a, b) => a.at - b.at);
    while (wire.length && wire[0].at <= clock) {
      const m = wire.shift();
      while (m.from.stamps.length && m.at - m.from.stamps[0] >= 2) m.from.stamps.shift();
      if (m.from.stamps.length >= 40) { stats.limited++; continue; }
      m.from.stamps.push(m.at);
      for (const p of peers.values()) {
        if (p === m.from || !p.alive || (m.to && p.id !== m.to)) continue;
        if (rnd() < .02) { stats.lost++; continue; }
        p.net.receive({ game: 'sunset-circuit', from: m.from.id, isHost: m.from.isHost, name: m.from.name, payload: m.payload });
      }
    }
  }
  // Every human is driven by the game's own AI, pressing the same buttons a player would.
  function run(seconds, until) {
    for (let i = 0, n = Math.round(seconds * 60); i < n; i++) {
      clock += 1 / 60;
      deliver();
      for (const p of peers.values()) {
        if (!p.alive) continue;
        p.net.update();
        const race = p.net.race;
        if (!race) continue;
        if (p.isHost) p.race = race;
        const me = race.player, waiting = race.count > 0;
        const input = !p.drive || p.net.spectator || waiting ? {} : C.think(race, C.trackOf(race.trackId), me);
        const s = p.net.tick(input);
        if (waiting && s.count <= 0) p.goAt = clock;
        p.seen.push(...s.fx.map(e => ({ race: p.started.length, type: e.type, kart: e.kart })));
      }
      if (until?.()) return true;
    }
    return false;
  }
  return { add, context, run, peers, stats, rnd, get clock() { return clock; } };
}
function lobby(guests, seed) {
  const w = world(seed);
  const host = w.add('peer-host', '房主', true);
  const friends = Array.from({ length: guests }, (_, i) => w.add('peer-' + (i + 1), '客人' + (i + 1), false, { skew: 37 * (i + 1) }));
  w.context();
  host.net.setSelf({ kart: 'owl', away: false });
  friends.forEach((p, i) => p.net.setSelf({ kart: C.KARTS[i % 4].id, away: false }));
  w.run(1.5);
  friends.forEach(p => { p.net.setSelf({ ready: true }); w.run(.4); });
  w.run(1.5);
  return { w, host, friends };
}

await test('pose is 20 bytes; six karts fit in about 200 base64 characters', () => {
  const s = C.createRace({ track: 'alps', rivals: 5 });
  const w = N.writer();
  for (const k of s.karts) N.writePose(w, k);
  assert.equal(w.b.length, 120);
  assert.ok(N.toB64(w.b).length <= 200);
  const k = Object.assign(s.karts[3], { x: 271.37, y: 35.5, z: -88.2, v: 55.5, progress: 2751.3, lap: 2, drift: true, driftDir: -1, charge: .72, boost: 1.9 });
  const one = N.writer();
  N.writePose(one, k);
  const p = N.readPose(N.reader(one.b));
  for (const [key, within] of [['x', .02], ['y', .01], ['z', .02], ['v', .01], ['progress', .1], ['charge', .01], ['boost', .02]]) {
    assert.ok(Math.abs(p[key] - k[key]) <= within, `${key}: ${p[key]} ${k[key]}`);
  }
  assert.ok(p.driftDir === -1 && p.lap === 2);
});

await test('lobby: settings are the host’s, the first four race, the fifth watches', () => {
  const { w, host, friends } = lobby(4);
  host.net.setSettings({ track: 'neon', tier: 'master', items: false });
  friends[0].net.setSettings({ track: 'alps' });
  w.run(2);
  for (const p of friends) assert.deepEqual(plain(p.net.view().settings), { track: 'neon', tier: 'master', items: false, backfill: true });
  const view = friends[3].net.view();
  assert.equal(view.full, true);
  assert.equal(view.spectator, true);
  assert.deepEqual(plain(view.roster.filter(r => r.slot >= 0).map(r => r.slot).sort()), [0, 1, 2, 3]);
  assert.ok(friends.slice(0, 3).every(p => !p.net.view().full && !p.net.view().spectator));
  host.net.hostStart(9);
  w.run(3);
  assert.equal(friends[3].spectator, true);
  assert.equal(friends[3].race.shadow, true);
  assert.ok(friends.slice(0, 3).every(p => !p.spectator && p.race.player.id > 0));
  assert.deepEqual(plain(host.race.karts.map(k => [k.name, k.ai])).slice(4), [['珊瑚号', true], ['海雾号', true]]);
  w.run(8);
  const lead = friends[3].race.karts[0], there = host.race.karts[0];
  assert.ok(Math.hypot(lead.x - there.x, lead.z - there.z) < 12, 'the spectator follows the race');
});

let report = null;
await test('host + 3 guests + 2 AI finish 3 laps with the same order and times; GO within 50 ms; events exactly once', () => {
  const { w, host, friends } = lobby(3, 11);
  const all = [host, ...friends];
  assert.ok(host.net.hostStart(4242));
  assert.ok(w.run(12, () => all.every(p => p.goAt !== null)), 'everyone reached GO');
  const go = all.map(p => p.goAt), spread = Math.max(...go) - Math.min(...go);
  assert.ok(spread <= .0505, `GO spread ${(spread * 1000).toFixed(0)} ms`);
  assert.ok(w.run(150, () => all.every(p => p.results)), 'results reached everyone: ' + all.map(p => !!p.results));
  w.run(3);
  const order = r => r.map(x => [x.id, x.name, x.done, x.time, x.best]);
  for (const p of friends) assert.deepEqual(order(p.results), order(host.results), p.id);
  assert.equal(host.results.length, 6);
  const humans = host.results.filter(r => r.id < 4);
  assert.ok(humans.every(r => r.done), JSON.stringify(host.results));
  for (const k of host.race.karts) assert.equal(k.lap, 3, `${k.name} laps`);
  const count = (p, type, kart) => p.seen.filter(e => e.type === type && e.kart === kart).length;
  let events = 0;
  for (const type of ['ready', 'hit', 'block', 'zapped', 'lap', 'finallap', 'finish', 'rocket', 'emp', 'shield', 'drop']) {
    for (let kart = 0; kart < 6; kart++) {
      const at = count(host, type, kart);
      events += at;
      for (const p of friends) assert.equal(count(p, type, kart), at, `${p.id} ${type} kart ${kart}`);
    }
  }
  for (let kart = 0; kart < 6; kart++) assert.deepEqual([count(host, 'lap', kart), count(host, 'finallap', kart), count(host, 'finish', kart)], [1, 1, 1]);
  const hits = host.seen.filter(e => e.type === 'hit').length;
  assert.ok(events > 40 && hits > 0, `${events} events, ${hits} hits`);
  const refused = [...host.net.members.values()].filter(m => m.refused);
  assert.deepEqual(plain(refused.map(m => [m.peerId, m.refused])).filter(r => r[1] !== 'unowned'), [], 'honest driving is believed');
  assert.ok([...host.net.members.values()].every(m => m.fix === 0), 'no corrections');
  assert.equal(w.stats.limited, 0, 'no rate-limit drops');
  assert.equal(w.stats.bad, 0, 'every payload is base64url and relay-valid');
  assert.ok(w.stats.largest < 1024 && w.stats.payload <= N.NET.payload, `largest ${w.stats.largest}, payload ${w.stats.payload}`);
  report = { go: +(spread * 1000).toFixed(0), sent: w.stats.sent, lost: w.stats.lost, largest: w.stats.largest, events, hits };
});

await test('smooth remotes: a guest draws the others within a few metres of the host', () => {
  const { w, host, friends } = lobby(1, 3);
  host.net.setSettings({ items: false });
  w.run(1.5);
  host.net.hostStart(1);
  w.run(12);
  const g = friends[0];
  let worst = 0, jump = 0, last = null;
  for (let i = 0; i < 600; i++) {
    w.run(1 / 60);
    const a = g.race.karts[0], b = host.race.karts[0];
    worst = Math.max(worst, Math.hypot(a.x - b.x, a.z - b.z));
    if (last) jump = Math.max(jump, Math.hypot(a.x - last[0], a.z - last[1]));
    last = [a.x, a.z];
  }
  assert.ok(worst < 14, `drawn ${worst.toFixed(1)} m from the host (100 ms behind at racing speed)`);
  assert.ok(jump < 2.5, `largest step between frames ${jump.toFixed(2)} m`);
});

await test('a silent guest is driven by the AI after 5 s and gets the kart back on return', () => {
  const { w, host, friends } = lobby(2, 21);
  host.net.hostStart(5);
  w.run(10);
  const g = friends[0], member = host.net.members.get(g.id), kart = host.race.karts[member.kartNo];
  g.alive = false;
  w.run(4);
  assert.ok(kart.remote && !kart.ai);
  w.run(2);
  assert.ok(!kart.remote && kart.ai && member.dropped);
  const from = kart.progress;
  w.run(4);
  assert.ok(kart.progress > from + 60, 'the AI drives on');
  g.alive = true;
  w.run(3);
  assert.ok(kart.remote && !kart.ai && !member.dropped);
  assert.ok(Math.hypot(g.race.player.x - kart.x, g.race.player.z - kart.z) < 14, 'their page takes the kart where it now is');
  const fix = member.fix;
  w.run(5);
  assert.equal(member.fix, fix, 'and is believed again');
});

await test('leaving for the lobby mid-race hands the kart to the AI at once', () => {
  const { w, host, friends } = lobby(1, 8);
  host.net.hostStart(2);
  w.run(8);
  friends[0].net.endRace();
  w.run(1.5);
  assert.ok(host.race.karts[1].ai && !host.race.karts[1].remote);
});

await test('host lost: a notice after 12 s, then carry on against the AI', () => {
  const { w, host, friends } = lobby(2, 31);
  host.net.hostStart(6);
  w.run(10);
  host.alive = false;
  w.run(11);
  assert.equal(friends[0].lostHost, false);
  w.run(2);
  assert.ok(friends.every(p => p.lostHost));
  const solo = friends[0].net.continueSolo();
  assert.ok(solo && !solo.shadow && solo.karts.every(k => k === solo.player || (k.ai && !k.remote)));
  const me = solo.player, at = solo.karts.map(k => k.progress);
  for (let i = 0; i < 600; i++) C.step(solo, C.think(solo, C.trackOf(solo.trackId), me));
  assert.ok(solo.karts.every((k, i) => k.progress > at[i] + 100), 'every kart is racing again');
});

await test('results lock 30 s after the first human if someone dawdles; a rematch keeps friends ready', () => {
  const { w, host, friends } = lobby(1, 44);
  host.net.hostStart(3);
  friends[0].drive = false;
  assert.ok(w.run(150, () => host.results && friends[0].results));
  const mine = host.results.find(r => r.id === 0), slow = host.results.find(r => r.id === 1);
  assert.ok(mine.done && !slow.done);
  assert.ok(host.race.t - mine.time >= 29.9 && host.race.t - mine.time < 36);
  friends[0].drive = true;
  host.net.endRace({ rematch: true });
  assert.ok(host.net.hostStart(4));
  w.run(9);
  assert.equal(friends[0].started.length, 2);
  assert.ok(!friends[0].spectator && friends[0].race.count <= 0);
});

await test('cheats: forged speed, skipped laps, floating karts and items never owned are refused', () => {
  const { w, host, friends } = lobby(1, 55);
  host.net.setSettings({ items: true });
  host.net.hostStart(8);
  friends[0].drive = false;
  w.run(7);
  const g = friends[0], member = host.net.members.get(g.id), kart = host.race.karts[1], raceId = 1;
  g.alive = false;                                       // from here the packets are written by hand
  const forge = (change, t) => {
    const fake = { ...kart, id: 1, x: member.raw.x, y: member.raw.y, z: member.raw.z, progress: member.raw.progress, v: 0, lap: kart.lap, finish: null,
      drift: false, air: false, boost: 0, charge: 0, steer: 0, respawn: 0, ...change };
    const out = N.writer();
    out.u16(raceId).u32((t + 10) * 1000).u32(0).u8(member.fix);
    N.writePose(out, fake);
    host.net.receive({ game: 'sunset-circuit', from: g.id, isHost: false, name: g.name, payload: { k: 'p', d: N.toB64(out.b) } });
  };
  const honest = () => { const fix = member.fix; forge({}, host.race.t); assert.equal(member.fix, fix); assert.equal(member.bad, 0); };
  const refuse = (why, change) => {
    honest();
    const fix = member.fix, before = plain([member.raw, kart.lap, kart.progress]);
    for (let i = 0; i < 3; i++) { member.refused = ''; forge(change, host.race.t + .01 * (i + 1)); assert.equal(member.refused, why, JSON.stringify(change)); }
    assert.equal(member.fix, fix + 1, 'three in a row send a correction');
    assert.deepEqual(plain([member.raw, kart.lap, kart.progress]), before, 'nothing forged is kept');
    w.run(.3);
  };
  refuse('speed', { v: 120 });
  refuse('speed', { x: member.raw.x + 120 });
  refuse('checkpoint', { lap: 3 });
  refuse('checkpoint', { progress: member.raw.progress + 700 });
  refuse('height', { y: member.raw.y + 80 });
  const q = N.writer();
  q.u16(raceId).u16(77).u8(0);
  kart.item = null; kart.roll = 0;
  const rockets = host.race.rockets.length, boost = kart.boost;
  host.net.receive({ game: 'sunset-circuit', from: g.id, isHost: false, name: g.name, payload: { k: 'q', d: N.toB64(q.b) } });
  assert.equal(member.refused, 'unowned');
  assert.ok(host.race.rockets.length === rockets && kart.boost === boost);
  C.giveItem(kart, 'shield');
  const again = N.writer();
  again.u16(raceId).u16(78).u8(0);
  for (let i = 0; i < 2; i++) host.net.receive({ game: 'sunset-circuit', from: g.id, isHost: false, name: g.name, payload: { k: 'q', d: N.toB64(again.b) } });
  assert.ok(kart.shield > 5 && kart.item === null, 'an owned item works, once');
  for (const bad of ['', '!!!', 'AAAA', 'A'.repeat(900)]) {
    host.net.receive({ game: 'sunset-circuit', from: g.id, isHost: false, name: g.name, payload: { k: 'p', d: bad } });
  }
  host.net.receive({ game: 'sunset-circuit', from: 'stranger', isHost: false, name: 'x', payload: { k: 'h', d: N.packJson(['owl', '#ffffff', 1, 0]) } });
  assert.ok(!host.net.members.has('stranger'));
});

// ---------------------------------------------------------------- the real relay
const sockets = [];
async function client(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  sockets.push(ws);
  const log = [];
  let closed = false;
  ws.addEventListener('message', e => log.push(JSON.parse(String(e.data))));
  ws.addEventListener('close', () => { closed = true; });
  await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }); });
  const until = async pred => {
    for (let i = 0; i < 300; i++) { const hit = log.find(pred); if (hit) return hit; await new Promise(r => setTimeout(r, 10)); }
    throw new Error('timed out');
  };
  return { log, until, closed: () => closed, send: o => ws.send(JSON.stringify({ v: 1, ...o })),
    sync: async t0 => { ws.send(JSON.stringify({ v: 1, type: 'ping', t0 })); await until(m => m.type === 'pong' && m.t0 === t0); } };
}

await test('relay.mjs: 60 racing messages deliver 40 without a disconnect, shared with the shooter; others stay at 12', async () => {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 });
  const { port } = await relay.start();
  try {
    const host = await client(port);
    host.send({ type: 'create_room', name: '房主', shirt: '#e52521' });
    const room = await host.until(m => m.type === 'room_created');
    const join = async name => {
      const c = await client(port);
      c.send({ type: 'knock', roomId: room.roomId, inviteCode: room.inviteCode, name, shirt: '#2266ff' });
      const knock = await host.until(m => m.type === 'knock_request' && m.name === name);
      host.send({ type: 'admit', knockId: knock.knockId });
      await c.until(m => m.type === 'welcome');
      return c;
    };
    const a = await join('甲'), b = await join('乙');
    const send = (from, game, n) => { for (let i = 0; i < n; i++) from.send({ type: 'table_msg', game, payload: { k: 'p', d: 'AAAA' } }); };
    const got = game => host.log.filter(m => m.type === 'table_msg' && m.game === game).length;
    send(a, 'sunset-circuit', 60);
    send(a, 'starlight-arena', 10);
    send(a, 'liars-tavern', 30);
    await a.sync(1); await host.sync(2);
    assert.equal(got('sunset-circuit'), 40);
    assert.equal(got('starlight-arena'), 0, 'one shared allowance');
    assert.equal(got('liars-tavern'), 12);
    send(b, 'starlight-arena', 25);
    send(b, 'sunset-circuit', 25);
    await b.sync(3); await host.sync(4);
    assert.equal(got('starlight-arena') + got('sunset-circuit') - 40, 40);
    assert.ok(!a.closed() && !b.closed());
  } finally {
    for (const ws of sockets) ws.close();
    await relay.stop?.();
    await relay.close?.();
  }
});

// ---------------------------------------------------------------- pages, on a stand-in DOM
function dom() {
  let writes = 0;
  const make = tag => {
    const node = {
      tagName: tag.toUpperCase(), children: [], attributes: {}, className: '', hidden: false,
      style: new Proxy({}, { set: (t, k, v) => { writes++; t[k] = v; return true; } }),
      appendChild(c) { this.children.push(c); return c; }, replaceChildren(...c) { this.children = c; },
      setAttribute(k, v) { this.attributes[k] = String(v); }, getAttribute(k) { return this.attributes[k] ?? null; },
      focus() {}, querySelector() { return null; }, getContext() { return null; }, click() { this.onclick?.(); },
    };
    let text = '';
    Object.defineProperty(node, 'textContent', { get: () => text + node.children.map(c => c.textContent).join(' '), set: v => { writes++; text = String(v); node.children = []; } });
    return node;
  };
  const all = (node, out = []) => { out.push(node); node.children.forEach(c => all(c, out)); return out; };
  return { make, all, writes: () => writes, document: { createElement: make, activeElement: null } };
}

await test('lobby and HUD: host, guest and full-squad views; settings tabs; the HUD writes only on change', () => {
  const d = dom(), page = vm.createContext({ document: d.document, console });
  for (const f of ['tracks.js', 'sim.js', 'karts.js', 'lobby.js', 'hud.js']) vm.runInContext(read(DIR + f), page, { filename: f });
  const picks = [], host = d.make('div');
  const lobbyView = page.CircuitLobby.create(host, { pick: p => picks.push(plain(p)), start() { picks.push('start'); }, ready() { picks.push('ready'); },
    settings() {}, mute() {}, exit() {}, drag() {} });
  const base = { mode: 'race', track: 'coast', kart: 'sunset', color: '#ffb23d', tier: 'veteran', items: true, backfill: true,
    records: { coast: { lap: 19.5, race: 52 } }, net: null, connected: false, muted: false };
  const find = key => d.all(host).find(n => n.attributes['data-key'] === key);
  lobbyView.show(base);
  for (const text of ['HAPPY RACE', '欢乐极速大奖赛', '● 单人模式', '大奖赛 3 站', '单人竞速', '计时赛', '好友联机', '落日海岸高速', '霓虹都市立交',
    '阿尔卑斯云海盘山', '火山熔岩峡谷', '星光彩虹云道', '即将开放', '落日', '珊瑚', '夜枭', '雪豹', '极速', '加速', '漂移操控', '车身重量', '开始比赛', '金牌', '0:19.50']) {
    assert.ok(host.textContent.includes(text), text);
  }
  assert.equal(d.all(host).filter(n => n.className.startsWith('swatch')).filter(n => n.tagName === 'BUTTON').length, 6);
  assert.ok(!find('track-volcano').onclick && find('track-volcano').attributes['aria-disabled'] === 'true');
  find('kart-owl').onclick(); find('paint-1').onclick(); find('go').onclick();
  assert.deepEqual(picks, [{ kart: 'owl' }, { color: '#ff5a36' }, 'start']);

  const squad = [0, 1, 2, 3].map(i => ({ peerId: 'p' + i, name: '车手' + i, kart: 'coral', color: '#ff5a36', ready: true, host: i === 0, slot: i }));
  const net = { role: 'guest', self: 'p9', settings: { track: 'alps', tier: 'master', items: false, backfill: true }, humans: 5, phase: 'lobby',
    ready: false, full: true, roster: [...squad, { peerId: 'p9', name: '迟到', kart: 'owl', color: '#38c6d9', ready: false, host: false, slot: -1 }] };
  lobbyView.render({ ...base, mode: 'online', connected: true, net });
  for (const text of ['● 联机 4/4', '车队已满 · 观战', '加入观战', '房主', '已准备', '大师']) assert.ok(host.textContent.includes(text), text);
  assert.ok(!find('tier-rookie') && !find('items-true'), 'guests read the rules as pills');
  assert.ok(!find('track-coast').onclick);
  picks.length = 0;
  find('go').onclick();
  assert.deepEqual(picks, ['ready']);
  lobbyView.render({ ...base, mode: 'online', connected: true, net: { ...net, ready: true, full: false, roster: squad.slice(0, 2) } });
  assert.ok(host.textContent.includes('取消准备') && host.textContent.includes('AI 补位'));
  lobbyView.render({ ...base, mode: 'online' });
  assert.ok(!find('go').onclick && host.textContent.includes('先在房子里开房'));

  const hudRoot = d.make('div'), hud = page.CircuitHud.create(hudRoot), s = page.CircuitCore.createRace({ rivals: 5 });
  hud.show();
  s.count = 0; s.t = 5; s.player.v = 30; s.player.item = 'rocket';
  hud.update(s, 1 / 60);
  for (const text of ['1 / 3 圈', '/6', '0:05.00', '108', 'km/h', '追踪导弹', 'E']) assert.ok(hudRoot.textContent.includes(text), text);
  hud.update(s, 1 / 60);
  const before = d.writes();
  for (let i = 0; i < 30; i++) hud.update(s, 1 / 60);
  assert.equal(d.writes(), before, 'nothing changed, nothing written');
  s.player.incoming = 20; hud.update(s, 1 / 60);
  assert.ok(hudRoot.textContent.includes('⚠ 导弹锁定!'));
  s.player.incoming = 0; hud.delta(-.42); hud.update(s, 1 / 60);
  assert.ok(hudRoot.textContent.includes('−0.42s'));
  assert.deepEqual([1, 2, 3, 4].map(page.CircuitHud.ordinal), ['1st', '2nd', '3rd', '4th']);

  const sheet = d.make('div'), rows = page.CircuitCore.results(s);
  page.CircuitHud.results(sheet, { title: 't', rows, points: { 0: 10 }, note: [], buttons: [['下一站', () => {}, true], ['返回大厅', () => {}]] });
  for (const text of ['总时间', '最快单圈', '差距', '积分', '下一站', '返回大厅']) assert.ok(sheet.textContent.includes(text), text);

  const settings = { assist: false, distance: 'mid', units: 'kmh', quality: 'auto', calm: null, mix: { engine: 1, sfx: 1, ui: 1 } };
  const previews = [], modal = d.make('div');
  const panel = page.CircuitHud.panel(modal, () => ({ settings, muted: false }), { change: p => Object.assign(settings, p), mix: (b, v) => { settings.mix[b] = v; },
    preview: b => previews.push(b), mute() {} });
  panel.open({ title: '暂停', online: true, buttons: [['继续 (Esc)', () => {}]] });
  assert.ok(modal.textContent.includes('联机比赛仍在进行') && modal.textContent.includes('转向辅助') && modal.textContent.includes('速度单位'));
  const tab = name => d.all(modal).find(n => n.tagName === 'BUTTON' && n.textContent === name).onclick();
  tab('音频混音');
  const sliders = d.all(modal).filter(n => n.type === 'range');
  assert.equal(sliders.length, 3);
  sliders[0].value = '40'; sliders[0].oninput(); sliders[0].onchange();
  assert.deepEqual([settings.mix.engine, previews], [.4, ['engine']]);
  tab('画面效果'); assert.ok(modal.textContent.includes('画质') && modal.textContent.includes('减弱镜头动态'));
  tab('键位说明'); for (const k of ['Space / Shift', 'S + E', 'Esc']) assert.ok(modal.textContent.includes(k), k);
  panel.close();
  assert.equal(panel.isOpen, false);
});

await test('paddock stage: the kart and turntable stay clear of both panels and the dock at four sizes', () => {
  const gfx = vm.createContext({ console, performance });
  vm.runInContext(read('vendor/three.min.js'), gfx);
  for (const f of ['tracks.js', 'sim.js', 'karts.js', 'scene.js']) vm.runInContext(read(DIR + f), gfx, { filename: f });
  const stage = gfx.CircuitScene.stage(gfx.THREE);
  stage.show('sunset', '#ffb23d');
  for (const [w, h] of [[1440, 900], [1280, 800], [1920, 1080], [1100, 700]]) {
    stage.resize(w, h);
    const box = stage.bounds(), free = gfx.CircuitScene.layout(w, h);
    assert.ok(box.left >= free.left && box.right <= free.left + free.width && box.top >= free.top && box.bottom <= free.top + free.height,
      `${w}×${h} ${JSON.stringify([box, free])}`);
    assert.ok(box.right - box.left > free.width * .6, 'and is not tiny');
  }
  const first = stage.model;
  stage.show('sunset', '#38c6d9');
  assert.equal(stage.model, first, 'paint changes in place');
  stage.show('owl', '#38c6d9');
  assert.equal(stage.model.id, 'owl');
  const yaw = stage.yaw;
  stage.drag(50); stage.update(1 / 60, false);
  assert.ok(stage.yaw > yaw + .4);
  const css = read(DIR + 'index.html');
  assert.match(css, /--pw:clamp\(272px,23vw,332px\)/);
  assert.match(css, /\.drag\{[^}]*cursor:grab/);
  assert.match(css, /\.drag\.grabbing\{cursor:grabbing\}/);
});

await test('branding, wiring and page rules', () => {
  const page = read(DIR + 'index.html'), scripts = [...page.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
  assert.equal(scripts.length, 10);
  for (const f of ['index.html', ...scripts.slice(1)]) {
    assert.doesNotMatch(read(DIR + f), /https?:\/\/|innerHTML|outerHTML|insertAdjacentHTML|\beval\s*\(|new Function|backdrop-filter|速度与激情|晚霞赛道/, f);
  }
  assert.match(page, /<title>HAPPY RACE · 欢乐极速大奖赛<\/title>/);
  assert.match(read('town-games.js'), /game\('sunset-circuit', 'HAPPY RACE',[\s\S]*?'3 条立体赛道 · 漂移氮气道具战 · 支持 1~4 人联机', \{ seamless: true \}\)/);
  assert.match(read('immersion.js'), /'sunset-circuit': '去飙车'/);
  assert.match(read('room.js'), /'sunset-circuit' \? '正在进入 HAPPY RACE…'/);
  assert.match(read('home.js'), /'sunset-circuit': 'HAPPY RACE'/);
  assert.ok(proto.houseNetProtocol.validateClientMessage({ v: 1, type: 'table_msg', game: 'sunset-circuit', payload: { k: 'p', d: 'AA' } }).ok);
  assert.match(fs.readFileSync(new URL('../server/relay.mjs', import.meta.url), 'utf8'), /new Set\(\['starlight-arena', 'sunset-circuit', 'fire-ice', 'splash-dash'\]\)/);
  const main = read(DIR + 'main.js');
  assert.match(main, /type: 'table_send', game: GAME/);
  assert.match(main, /d\.type === 'net_ctx'/);
  assert.match(main, /net\.receive\(d\.msg\)/);
});

console.log('\n  online race:', JSON.stringify(report));
console.log(`circuit-net: ${passed} passed, 0 failed`);
