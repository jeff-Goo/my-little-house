// Node only: the tavern's rules, AI, audio and table controller, with a mock relay that routes
// exactly as server/relay.mjs does.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const url = f => new URL('../arcade/' + f, import.meta.url);
const read = f => readFileSync(url(f), 'utf8');
const FILES = ['rules.js', 'ai.js', 'net-table.js', 'voice.js', 'audio.js'];
const ctx = vm.createContext({ URL, setTimeout, clearTimeout });
vm.runInContext(read('net-protocol.js'), ctx);
for (const f of FILES) vm.runInContext(read('games/liars-tavern/' + f), ctx, { filename: f });
const { TavernRules: R, TavernAI: AI, TavernNet: N, TavernAudio: A, TavernVoice: V, houseNetProtocol: P } = ctx;
const plain = v => JSON.parse(JSON.stringify(v));
const card = (id, rank) => ({ id, rank });

function playing(seed = 1) {
  const s = R.create({ rng: R.rng(seed) });
  assert.ok(R.start(s) && R.beginPlay(s));
  return s;
}

// audio.js may fetch its own recordings, and nothing else.
const ownSounds = (file, code) => (file === 'audio.js' ? code.replace("globalThis.fetch('./sfx/' + fileOf(name))", '') : code);

test('self-contained classic scripts', () => {
  for (const f of FILES) assert.doesNotMatch(ownSounds(f, read('games/liars-tavern/' + f)),
    /innerHTML|\beval\s*\(|new Function|\bfetch\(|https?:\/\/|^\s*(import|export)\s|requestAnimationFrame/m, f);
});

test('the 3D view is classic scripts too, and each round shows its target card', () => {
  for (const f of ['scene.js', 'characters.js', 'cards.js', 'revolver.js', 'voice.js', 'main.js'])
    assert.doesNotMatch(read('games/liars-tavern/' + f), /innerHTML|\beval\s*\(|new Function|\bfetch\(|https?:\/\/|^\s*(import|export)\s/m, f);
  assert.match(read('games/liars-tavern/main.js'), /cards\.showcase\(s\.tableRank\)/);
  assert.match(read('games/liars-tavern/cards.js'), /function showcase\(rank\)[\s\S]+Math\.PI \* 2[\s\S]+showcase,/);
  assert.match(read('games/liars-tavern/index.html'), /voice\.js"><\/script>[\s\S]+main\.js/);
});

// The revolver with real three.js maths and a hand-cranked clock.
function armoury() {
  const box = vm.createContext({ console });
  for (const f of ['vendor/three.min.js', 'games/liars-tavern/revolver.js']) vm.runInContext(read(f), box, { filename: f });
  const THREE = box.THREE, jobs = new Set(), log = [], held = [];
  let time = 0;
  const tween = (seconds, fn, { delay = 0, ease = k => k, done } = {}) => {
    const job = { t: -delay, seconds, fn, ease, done };
    jobs.add(job);
    return job;
  };
  const note = (...event) => log.push({ t: time, event: event.join(' ') });
  const camera = { position: new THREE.Vector3(0, 1.7, 1.95) };
  const stage = {
    TABLE_Y: 0.78, scene: new THREE.Scene(), camera, isStill: () => false,
    kit: {
      THREE, tween, cancel: job => jobs.delete(job), after: (s, fn) => tween(0.001, () => {}, { delay: s, done: fn }),
      easeOut: k => 1 - (1 - k) ** 3, shapes: new Proxy({}, { get: () => () => null }),
      baker: () => ({ add() { return this; }, build: () => new THREE.Group() }),
    },
    anchor: () => ({ position: new THREE.Vector3(0, 1.45, 1.25) }),
    focus: (_, level) => note('focus', level), flash: () => note('flash'), shake: () => note('shake'), puff: () => note('puff'),
  };
  const audio = { play: n => note('play', n), stop: n => note('stop', n), heartbeat: on => note('heartbeat', on),
    duck() {}, dryClick: () => note('dryClick') };
  const folk = {
    seatPoint: (local, x, y, z, out) => out.set(-x, y, z - 1.52),      // the seat across the table, facing you
    holdGun: (local, grip, phase) => held.push({ local, grip: !!grip, phase }),
  };
  const gun = box.TavernRevolver.create(stage, { audio });
  const run = seconds => {
    for (const end = time + seconds; time < end - 1e-9;) {
      const dt = Math.min(0.02, end - time);
      time += dt;
      for (const job of [...jobs]) {
        if (!jobs.has(job) || (job.t += dt) < 0) continue;
        const k = Math.min(1, job.t / job.seconds);
        job.fn(job.ease(k), k);
        if (k >= 1 && jobs.delete(job)) job.done?.();
      }
    }
  };
  // How squarely the barrel points from the gun toward a place.
  const aim = (x, y, z) => {
    const to = new THREE.Vector3(x, y, z).sub(new THREE.Vector3(...gun.debug().position)).normalize();
    return gun.barrel(new THREE.Vector3()).dot(to);
  };
  const when = event => log.find(e => e.event === event)?.t;
  return { gun, folk, run, aim, when, log, held, THREE, BEATS: box.TavernRevolver.BEATS, camera };
}

test('revolver: an opponent lifts it cleanly, spins, raises clear of their head and waits', () => {
  const a = armoury(), c = a.camera.position;
  assert.equal(a.BEATS.shot * 1000, N.TIMING.trigger, 'choreography matches the host timer');
  a.gun.arm(2, new a.THREE.Vector3(0, 0, -1.52), a.folk);
  a.run(1.1);
  assert.ok(a.aim(c.x, c.y, c.z) < 0.85, 'does not point at the host camera');
  assert.equal(a.held.at(-1).phase, 'reach');
  a.run(1.3);
  assert.equal(a.held.at(-1).phase, 'self');
  const muzzle = a.gun.muzzle();
  assert.ok(Math.abs(muzzle.x) >= 0.28, `muzzle stays clear of opponent head (x=${muzzle.x.toFixed(3)})`);
  assert.ok(a.aim(0, 1.44, -1.52) > 0.88 && a.aim(c.x, c.y, c.z) < 0.35, 'aimed beside holder temple');
  assert.ok(a.log.some(e => e.event === 'stop revolver-spin' && e.t > a.when('play revolver-spin')));
  const cock = a.log.filter(e => e.event === 'play metal-cock').at(-1).t;
  assert.ok(a.log.filter(e => e.event === 'stop revolver-spin').at(-1).t < cock, 'the spin is silent before the cock');
  assert.ok(a.BEATS.shot - cock >= 1.4, 'suspenseful slow burn');
  assert.ok(a.log.some(e => e.event === 'heartbeat true' && e.t >= cock - 0.01));
  a.run(a.BEATS.shot - 2.4);
  a.gun.fire(false);
  assert.ok(a.log.some(e => e.event === 'dryClick') && !a.log.some(e => e.event === 'flash'));
  a.run(2);
  assert.deepEqual([a.held.at(-1).grip, a.gun.debug().holder], [false, null]);
  assert.ok(Math.abs(a.gun.debug().position[1] - 0.816) < 0.01, 'back on the table');
});

test('revolver: your own turn brings the barrel to your face and a live round flashes', () => {
  const a = armoury(), c = a.camera.position;
  a.gun.arm(0, new a.THREE.Vector3(0, 0, 1.6), a.folk);
  a.run(3);
  assert.ok(a.aim(c.x, c.y, c.z) > 0.9);
  const cock = a.when('play metal-cock');
  assert.ok(a.BEATS.shot - cock >= 1.35, `held ${a.BEATS.shot - cock}`);
  a.run(a.BEATS.shot - 3);
  a.gun.fire(true);
  for (const event of ['play revolver-bang', 'flash', 'shake']) assert.ok(a.when(event) !== undefined, event);
  a.run(1.5);
  assert.equal(a.gun.debug().holder, null);
  // A new round in the middle of the sequence leaves nothing behind.
  a.gun.arm(0, new a.THREE.Vector3(0, 0, 1.6), a.folk);
  a.run(0.9);
  const before = a.log.length;
  a.gun.rest();
  a.run(5);
  assert.ok(!a.log.slice(before).some(e => e.event.startsWith('play ')), 'cancelled beats never fire');
});

test('rules: deck, deal and turn validation', () => {
  const deck = R.deck();
  assert.equal(deck.length, 20);
  assert.deepEqual(plain(deck.map(c => c.id)), Array.from({ length: 20 }, (_, i) => 'c' + i));
  for (const [rank, n] of [['Q', 6], ['K', 6], ['A', 6], ['JOKER', 2]]) assert.equal(deck.filter(c => c.rank === rank).length, n);
  const s = playing(3);
  assert.ok(s.hands.every(h => h.length === 5));
  assert.equal(new Set(s.hands.flat().map(c => c.id)).size, 20);
  assert.ok(['Q', 'K', 'A'].includes(s.tableRank));
  const own = s.hands[0].map(c => c.id), t = s.turnId;
  assert.equal(R.callLiar(s, 0, t), false, 'nothing to call yet');
  for (const bad of [[], own.slice(0, 4), [own[0], own[0]], [s.hands[1][0].id], 'c0', null])
    assert.equal(R.play(s, 0, bad, t), false);
  assert.equal(R.play(s, 1, [s.hands[1][0].id], t), false);
  assert.equal(R.play(s, 0, [own[0]], t - 1), false);
  assert.ok(R.play(s, 0, own.slice(0, 2), t));
  assert.deepEqual([s.hands[0].length, s.turn, s.pileCount, s.lastPlay.count], [3, 1, 2, 2]);
  assert.equal(R.callLiar(s, 1, t), false, 'stale turnId');
});

test('rules: honest, lie and wild verdicts', () => {
  for (const [ranks, lied] of [[['Q', 'Q'], false], [['JOKER', 'Q'], false], [['JOKER', 'JOKER'], false], [['Q', 'K'], true]]) {
    const s = playing();
    s.tableRank = 'Q';
    s.hands[0] = ranks.map((r, i) => card('x' + i, r));
    R.play(s, 0, ['x0', 'x1'], s.turnId);
    assert.ok(R.callLiar(s, 1, s.turnId));
    assert.deepEqual([s.reveal.lied, s.reveal.accused, s.reveal.challenger, s.reveal.loser],
      [lied, 0, 1, lied ? 0 : 1]);
    assert.equal(s.phase, 'reveal');
  }
});

test('rules: forced call when nobody else holds cards', () => {
  let s = playing();
  s.hands[2] = []; s.hands[3] = []; s.hands[0] = [card('a', 'Q')];
  R.play(s, 0, ['a'], s.turnId);                              // seat 1 is now the only holder
  assert.ok(s.turn === 1 && R.mustCallLiar(s, 1));
  assert.equal(R.play(s, 1, [s.hands[1][0].id], s.turnId), false);
  assert.ok(R.callLiar(s, 1, s.turnId));
  s = playing();
  s.hands[1] = []; s.hands[2] = []; s.hands[3] = [];
  R.play(s, 0, [s.hands[0][0].id], s.turnId);                 // nobody else has cards at all
  assert.ok(s.turn === 1 && R.mustCallLiar(s, 1));
  assert.ok(!R.mustCallLiar(s, 0));
  s = playing();
  s.hands[1] = [];
  R.play(s, 0, [s.hands[0][0].id], s.turnId);
  assert.ok(s.turn === 2 && !R.mustCallLiar(s, 2), 'empty seats are skipped');
});

test('rules: each revolver has one bullet in six chambers and is never reshuffled', () => {
  for (let bullet = 0; bullet < 6; bullet++) {
    const s = playing(bullet + 11), bullets = s.bullets.slice();
    s.bullets[0] = bullet;
    for (let k = 0; k <= bullet; k++) {
      s.phase = 'reveal'; s.shot = null; s.reveal = { loser: 0, cards: [] };
      assert.equal(R.pullTrigger(s, 1), null);
      const shot = R.pullTrigger(s, 0);
      assert.deepEqual(plain(shot), { seat: 0, live: k === bullet, k });
      assert.equal(R.pullTrigger(s, 0), null, 'one pull per verdict');
      assert.ok(R.nextRound(s));
    }
    assert.equal(s.alive[0], false);
    assert.equal(s.hands[0].length, 0);
    assert.deepEqual(plain(s.bullets.slice(1)), plain(bullets.slice(1)));
  }
});

function noLeak(s) {
  const pub = R.publicState(s), text = JSON.stringify(pub);
  assert.doesNotMatch(text, /bullet|hands|"rng"/);
  if (s.phase === 'playing' || s.phase === 'dealing') assert.doesNotMatch(text, /"c\d+"|JOKER|"cards"/, 'card leak');
  if (pub.lastPlay) assert.deepEqual(Object.keys(plain(pub.lastPlay)), ['seat', 'count']);
}

test('rules and AI: 300 matches reach one survivor with only legal moves and no public leak', () => {
  const wins = [0, 0, 0, 0];
  for (let game = 1; game <= 300; game++) {
    const random = R.rng(game * 7919), s = R.create({ rng: random });
    R.start(s);
    const starters = [];
    for (let n = 0; s.phase !== 'ended'; n++) {
      assert.ok(n < 1000, 'match never ended');
      noLeak(s);
      if (s.phase === 'dealing') { starters.push(s.starter); R.beginPlay(s); continue; }
      if (s.phase === 'playing') {
        const seat = s.turn, pub = R.publicState(s), own = R.privateHand(s, seat);
        assert.deepEqual(Object.keys(plain(own)), ['matchId', 'round', 'cards']);
        const move = AI.decideAction(pub, own.cards, AI.PERSONALITIES[seat % 3], random);
        assert.ok(move.delayMs >= 850 && move.delayMs <= 1750);
        if (pub.mustCall) assert.equal(move.action, 'liar');
        const ok = move.action === 'liar' ? R.callLiar(s, seat, s.turnId) : R.play(s, seat, move.cardIds, s.turnId);
        assert.ok(ok, `illegal ${JSON.stringify(move)}`);
        continue;
      }
      assert.ok(R.pullTrigger(s, s.reveal.loser));
      R.nextRound(s);
    }
    noLeak(s);
    assert.equal(s.alive.filter(Boolean).length, 1);
    assert.equal(starters[0], 0);
    wins[s.winner]++;
  }
  assert.ok(wins.every(n => n > 20), wins.join());
});

test('AI: impossible claims are always called; no call on an empty table', () => {
  const hand = [card('a', 'Q'), card('b', 'Q'), card('c', 'JOKER'), card('d', 'Q'), card('e', 'Q')];
  const pub = { tableRank: 'Q', turn: 1, pileCount: 3, lastPlay: null, mustCall: false };
  for (let i = 0; i < 50; i++) {
    const random = R.rng(i);
    assert.equal(AI.decideAction(pub, hand, AI.PERSONALITIES[i % 3], random).action, 'play');
    assert.equal(AI.decideAction({ ...pub, lastPlay: { seat: 0, count: 3 }, pileCount: 4 },
      hand.concat(card('f', 'Q')), AI.PERSONALITIES[i % 3], random).action, 'liar');
  }
  assert.deepEqual(plain(AI.PERSONALITIES.map(p => [p.mask, p.shirt])),
    [['fox', '#8e4a6b'], ['wolf', '#2e6b62'], ['crow', '#3b4e7a']]);
});

test('audio: recordings exist and nothing throws without audio', () => {
  assert.equal(A.SOUNDS.length, 20);
  for (const name of ['voice-liar', 'voice-liar-alt', 'revolver-spin', 'revolver-dryfire']) assert.ok(A.SOUNDS.includes(name), name);
  assert.equal(A.stop('revolver-spin'), false);
  assert.equal(A.playVoice('chuckle', 'fox'), false, 'silent without audio');
  for (const name of A.SOUNDS) assert.ok(existsSync(url(`games/liars-tavern/sfx/${name}.m4a`)), name);
  A.unlock(); A.startFire(); A.duck(true); A.heartbeat(true); A.dryClick(); A.suspense(); A.stopAll();
  assert.equal(A.play('card-place'), false);
  assert.equal(A.setMuted(true), true);
});

test('audio: element fallback, looping hearth and mute under a fake Audio', () => {
  const made = [];
  class Audio {
    constructor(src) { Object.assign(this, { src, plays: 0, paused: true }); made.push(this); }
    play() { this.plays++; this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  const box = vm.createContext({ Audio, setInterval: () => 1, clearInterval() {} });
  vm.runInContext(read('games/liars-tavern/audio.js'), box);
  const a = box.TavernAudio;
  a.startFire(); a.unlock();
  const fire = made.find(x => x.src === './sfx/tavern-fire.m4a');
  assert.ok(fire.loop && !fire.paused && fire.volume === 0.26);
  for (let i = 0; i < 8; i++) assert.ok(a.play('card-place'));
  const pool = made.filter(x => x.src === './sfx/card-place.m4a');
  assert.deepEqual(pool.map(x => x.plays), [8], 'one element per sound, made on demand');
  assert.ok(pool.every(x => x.preservesPitch === false && x.playbackRate >= 0.95 && x.playbackRate <= 1.05));
  assert.ok(a.playVoice('chuckle', 'wolf'));
  assert.equal(a.playVoice('laugh', 'fox'), false, 'voices are spaced out');
  assert.ok(a.playVoice('sigh', 'fox', { force: true }));
  const voice = kind => made.find(x => x.src === `./sfx/voice-${kind}.m4a` && x.plays);
  assert.deepEqual([voice('chuckle').playbackRate, voice('sigh').playbackRate], [0.86, 1.12]);
  assert.ok(voice('chuckle').preservesPitch === false);
  const only = name => made.filter(x => x.src === `./sfx/${name}.m4a`);
  assert.ok(a.dryClick(), 'the recorded dry fire');
  assert.ok(only('revolver-dryfire').some(x => x.plays));
  assert.ok(a.play('revolver-spin') && a.stop('revolver-spin', 0));
  assert.ok(only('revolver-spin').every(x => x.paused && x.volume === 0.75));
  assert.ok(a.playVoice('liar-alt', 'wolf', { force: true }));
  assert.equal(only('voice-liar-alt').find(x => x.plays).playbackRate, 0.86);
  a.setMuted(true);
  assert.ok(fire.paused && made.every(x => x.muted) && !a.play('card-fan'));
});

test('audio: over http every sound is a decoded buffer and no media element is made', async () => {
  const sources = [], asked = [];
  const node = () => ({ connect() {}, disconnect() {},
    gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime(v) { this.value = v; } } });
  class AudioContext {
    constructor() { Object.assign(this, { state: 'running', currentTime: 0, destination: {} }); }
    createGain() { return node(); }
    createBufferSource() {
      const source = { ...node(), playbackRate: { value: 1 }, started: 0, stopped: 0,
        start() { this.started++; }, stop() { this.stopped++; } };
      sources.push(source);
      return source;
    }
    decodeAudioData(data, ok) { ok({ file: data }); }
  }
  const box = vm.createContext({ AudioContext, location: { protocol: 'http:' }, setTimeout,
    Audio: class { constructor() { throw new Error('no media element expected'); } },
    fetch: async url => { asked.push(url); return { ok: true, arrayBuffer: async () => url }; } });
  vm.runInContext(read('games/liars-tavern/audio.js'), box);
  const a = box.TavernAudio;
  a.unlock(); a.startFire(); a.unlock();
  for (let i = 0; i < 200 && a.stats().decoded < a.SOUNDS.length; i++) await new Promise(r => setTimeout(r, 10));
  assert.equal(a.stats().decoded, a.SOUNDS.length);
  assert.equal(asked.length, a.SOUNDS.length, 'each recording is fetched once');
  assert.ok(asked.slice(0, 6).includes('./sfx/card-slide.m4a') && asked.every(u => u.startsWith('./sfx/')));
  assert.equal(sources.filter(s => s.loop && s.started).length, 1, 'one hearth, however often unlocked');
  for (let i = 0; i < 9; i++) assert.ok(a.play('card-place'));
  const shots = sources.filter(s => s.buffer.file.endsWith('card-place.m4a'));
  assert.equal(shots.length, 9);
  assert.equal(shots.filter(s => !s.stopped).length, 4, 'copies are capped');
  assert.ok(a.playVoice('chuckle', 'wolf'));
  assert.equal(sources.at(-1).playbackRate.value, 0.86);
  assert.ok(a.play('revolver-spin') && a.stop('revolver-spin', 0) && sources.at(-1).stopped);
  a.setMuted(true);
  assert.ok(sources.find(s => s.loop).stopped && !a.play('card-fan'));
  assert.equal(a.stats().elements, 0);
});

// ---------------------------------------------------------------- the online table

function world() {
  let time = 1000, ids = 0;
  const timers = new Map();
  const setT = (fn, ms) => { timers.set(++ids, { at: time + ms, fn, id: ids }); return ids; };
  const clearT = id => timers.delete(id);
  const run = (ms, until) => {
    const end = time + ms;
    for (;;) {
      if (until && until()) return true;
      let next = null;
      for (const t of timers.values()) if (t.at <= end && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) next = t;
      if (!next) break;
      timers.delete(next.id);
      time = next.at;
      next.fn();
    }
    time = end;
    return !!(until && until());
  };

  const clients = new Map();
  const context = id => ({
    online: true, isHost: id === 'host', hostId: 'host',
    self: { peerId: id, name: clients.get(id).name, shirt: '#112233' },
    peers: [...clients.values()].filter(c => c.id !== id && c.connected)
      .map(c => ({ peerId: c.id, name: c.name, shirt: '#112233', isHost: c.id === 'host' })),
  });
  const refresh = () => { for (const c of clients.values()) if (c.connected) c.table.receive({ v: 1, type: 'net_ctx', net: context(c.id) }); };
  const traffic = [];                       // every message actually delivered: {from, to, payload}
  const dropped = [];
  function deliver(from, data) {
    const sender = clients.get(from);
    if (!sender.connected) return;
    const check = P.validateClientMessage({ v: 1, type: 'table_msg', game: data.game, to: data.to, payload: data.payload });
    assert.ok(check.ok, 'relay would reject ' + JSON.stringify(data.payload));
    sender.sentAt = sender.sentAt.filter(t => time - t < 2000);
    if (sender.sentAt.length >= 12) { dropped.push({ from, payload: data.payload }); return; }
    sender.sentAt.push(time);
    const targets = data.to === undefined ? [...clients.keys()].filter(id => id !== from) : [data.to];
    for (const to of targets) {
      const target = clients.get(to);
      if (!target || !target.connected || to === from) continue;
      const msg = { game: data.game, from, name: sender.name, shirt: '#112233', isHost: from === 'host',
        payload: plain(check.msg.payload), ts: time };
      traffic.push({ from, to, payload: msg.payload });
      setT(() => target.connected && target.table.receive({ v: 1, type: 'table_recv', msg }), 5);
    }
  }
  function join(id, mask, extra = {}) {
    const client = { id, name: id === 'host' ? '房主' : '客人' + id, sentAt: [], connected: true, parent: [], events: [] };
    client.table = N.create({
      mask, rng: R.rng(id.length * 31 + id.charCodeAt(id.length - 1)), now: () => time, setTimeout: setT, clearTimeout: clearT,
      post: data => { client.parent.push(plain(data)); if (data.type === 'table_send') deliver(id, plain(data)); },
      onEvent: name => client.events.push(name),
      ...extra,
    });
    clients.set(id, client);
    client.table.receive({ v: 1, type: 'init', game: 'liars-tavern', selfName: client.name, selfShirt: '#112233', net: context(id) });
    refresh();
    return client;
  }
  return { clients, join, run, refresh, traffic, dropped, context, now: () => time, setTimeout: setT, clearTimeout: clearT };
}

// A guest may only ever receive its own cards, and nothing about the bullets.
function audit(w) {
  const dealt = new Map();                       // round -> card id -> the one peer it was sent to
  for (const { to, from, payload } of w.traffic) {
    const text = JSON.stringify(payload);
    assert.doesNotMatch(text, /bullet/i);
    if (payload.k === 'rtc') continue;                        // voice set-up is friend to friend, checked below
    if (from !== 'host') { assert.equal(to, 'host', 'guest traffic goes to the host only'); continue; }
    if (payload.k === 'hand') {
      const round = `${payload.matchId}:${payload.round}`;
      if (!dealt.has(round)) dealt.set(round, new Map());
      for (const { id } of payload.cards) {
        assert.ok((dealt.get(round).get(id) ?? to) === to, `${id} was sent to two players`);
        dealt.get(round).set(id, to);
      }
    } else if (payload.k !== 'reveal') assert.doesNotMatch(text, /"c\d+"|"rank"|"cards"/, payload.k);
  }
}

// Every human moves through the public controller API with a legal choice.
function humansPlay(w) {
  for (const c of w.clients.values()) {
    if (!c.connected) continue;
    const v = c.table.view();
    if (v.canCall && (v.mustCall || v.state.pileCount > 3)) c.table.callLiar();
    else if (v.canPlay) c.table.play([v.hand[0].id]);
  }
}
function finishMatch(w) {
  const host = w.clients.get('host');
  for (let i = 0; i < 4000 && host.table.view().phase !== 'ended'; i++) {
    humansPlay(w);
    w.run(500);
  }
  assert.equal(host.table.view().phase, 'ended');
  w.run(6000);
}

// What a guest holds must equal what it was privately sent, never another seat's cards.
function checkHands(w) {
  const owner = new Map();
  for (const c of w.clients.values()) {
    const v = c.table.view();
    if (!c.connected || v.phase !== 'playing') continue;
    for (const k of v.hand) {
      assert.ok(!owner.has(k.id), 'two players hold ' + k.id);
      owner.set(k.id, c.id);
    }
  }
}

for (const size of [2, 4]) {
  test(`online: a ${size}-player match with private hands, masks and matching tables`, () => {
    const w = world();
    const host = w.join('host', 'owl');
    const guests = Array.from({ length: size - 1 }, (_, i) => w.join('g' + (i + 1), 'crow'));
    w.run(100);
    for (const c of [host, ...guests]) {
      const v = c.table.view();
      assert.equal(v.seats.filter(s => !s.ai).length, size);
      assert.equal(v.seats.find(s => s.seat === v.mySeat).local, 0);
      assert.equal(v.seats[1].mask, 'crow');
      assert.equal(v.seats[0].mask, 'owl');
    }
    assert.ok(guests[0].table.setMask('wolf'));
    w.run(100);
    assert.equal(host.table.view().seats[1].mask, 'wolf');
    assert.equal(guests.at(-1).table.view().seats[1].mask, 'wolf');
    assert.equal(guests[0].table.start(), false, 'only the host deals');
    assert.ok(host.table.start());
    w.run(1500);
    assert.equal(guests[0].table.setMask('fox'), false, 'no changing masks mid-match');
    for (const g of guests) {
      const v = g.table.view();
      assert.equal(v.hand.length, 5);
      assert.equal(v.seats[1].mask, 'wolf');
      assert.deepEqual(plain(v.state.handCounts), [5, 5, 5, 5]);
    }
    checkHands(w);
    const hands = w.traffic.filter(m => m.payload.k === 'hand');
    assert.equal(hands.length, size - 1);
    for (let i = 0; i < 40; i++) { humansPlay(w); w.run(500); checkHands(w); }
    finishMatch(w);
    audit(w);
    assert.equal(w.dropped.length, 0, 'the host stays under the relay limit');
    for (const c of [host, ...guests]) {
      assert.equal(c.table.view().phase, 'ended');
      assert.equal(c.table.view().state?.winner ?? c.table.view().ended.winner, host.table.view().state.winner);
      assert.equal(c.parent.filter(m => m.type === 'score').length, 1, c.id + ' score');
    }
  });
}

test('online: spoofed and stale messages are rejected', () => {
  const w = world();
  const host = w.join('host'), g = w.join('g1'), h = w.join('g2');
  w.run(100);
  host.table.start();
  w.run(1500);
  const before = plain(g.table.view());
  const inject = (to, from, isHost, payload) => to.table.receive({ v: 1, type: 'table_recv',
    msg: { game: 'liars-tavern', from, name: 'x', shirt: '#000000', isHost, payload, ts: w.now() } });
  const fake = { ...plain(w.traffic.filter(m => m.to === 'g1' && m.payload.k === 'state').at(-1).payload), turn: 3, tableRank: 'Z' };
  inject(g, 'g2', false, { ...fake, seq: fake.seq + 100, isHost: true });
  inject(g, 'g2', true, { ...fake, seq: fake.seq + 100 });                 // not the host's peer id
  inject(g, 'host', false, { ...fake, seq: fake.seq + 100 });
  inject(g, 'host', true, { ...fake, seq: fake.seq });                      // replay
  inject(g, 'host', true, { ...fake, seq: 1 });
  inject(g, 'host', true, { k: 'hand', matchId: 'x', round: 1, cards: [], seq: 2 });
  assert.deepEqual(plain(g.table.view()), before);
  // The host ignores guests that claim another turn, another player's cards or a stale turnId.
  assert.equal(host.table.view().state.turn, 0);
  const turnId = host.table.view().state.turnId;
  inject(host, 'g1', false, { k: 'play', cardIds: [g.table.view().hand[0].id], turnId, seat: 0 });
  inject(host, 'stranger', false, { k: 'liar', turnId });
  assert.equal(host.table.view().state.turnId, turnId);
  host.table.play([host.table.view().hand[0].id]);
  w.run(100);
  const now = host.table.view().state.turnId, mine = g.table.view().hand;
  inject(host, 'g1', false, { k: 'play', cardIds: [h.table.view().hand[0].id], turnId: now });
  inject(host, 'g1', false, { k: 'play', cardIds: [mine[0].id], turnId });
  inject(host, 'g1', true, { k: 'play', cardIds: [mine[0].id], turnId: now });
  assert.equal(host.table.view().state.turnId, now);
  inject(host, 'g1', false, { k: 'play', cardIds: [mine[0].id], turnId: now });
  assert.equal(host.table.view().state.turnId, now + 1);
});

test('online: emotes are rate limited to one per 1.5s', () => {
  const w = world();
  const host = w.join('host'), g = w.join('g1');
  w.run(100);
  host.table.start();
  w.run(1500);
  const count = () => w.traffic.filter(m => m.from === 'host' && m.payload.k === 'emote' && m.payload.seat === 1).length;
  for (let i = 0; i < 5; i++) g.table.sendEmote('lol');
  w.run(100);
  assert.equal(count(), 1);
  w.run(1500);
  assert.ok(g.table.sendEmote('eyes'));
  assert.equal(g.table.sendEmote('blink'), false, 'local cooldown');
  w.run(100);
  assert.equal(count(), 2);
});

test('online: a leaving guest is played by AI, then reclaims the seat', () => {
  const w = world();
  const host = w.join('host'), g = w.join('g1', 'owl');
  w.run(100);
  host.table.start();
  w.run(1500);
  host.table.play([host.table.view().hand[0].id]);
  w.run(100);
  assert.equal(host.table.view().state.turn, 1);
  g.connected = false;
  w.refresh();
  const seat = () => host.table.view().seats[1];
  assert.ok(seat().ai && seat().mask === 'owl' && seat().name === '客人g1' && seat().shirt === '#112233');
  const turnId = host.table.view().state.turnId;
  w.run(2000);
  assert.ok(host.table.view().state.turnId > turnId, 'the AI played the seat');
  g.connected = true;
  w.refresh();
  g.table.receive({ v: 1, type: 'table_recv', msg: null });
  // The same peer reopens the tavern.
  g.table.dispose();
  const again = w.join('g1', 'fox');
  w.run(200);
  assert.ok(!seat().ai && seat().mask === 'owl', 'the seat and its mask are reclaimed');
  const v = again.table.view();
  assert.equal(v.mySeat, 1);
  assert.equal(v.hand.length, v.state.handCounts[1]);
  finishMatch(w);
  audit(w);
});

test('online: closing the overlay hands the seat over; an idle player is auto-played after 30s', () => {
  const w = world();
  const host = w.join('host'), g = w.join('g1');
  w.run(100);
  host.table.start();
  w.run(1500);
  const turnId = host.table.view().state.turnId;
  w.run(29000);
  assert.equal(host.table.view().state.turnId, turnId);
  w.run(1500);
  assert.ok(host.table.view().state.turnId > turnId);
  g.table.exit();
  w.run(100);
  assert.ok(host.table.view().seats[1].ai);
  assert.equal(g.parent.at(-1).type, 'exit');
});

test('online: when the host leaves the guest can carry on alone', () => {
  for (const how of ['exit', 'disconnect', 'silent']) {
    const w = world();
    const host = w.join('host'), g = w.join('g1');
    w.run(100);
    host.table.start();
    w.run(1500);
    if (how === 'exit') host.table.exit();
    else if (how === 'silent') host.table.dispose();
    else { host.connected = false; g.table.receive({ v: 1, type: 'net_ctx', net: { online: false } }); }
    w.run(how === 'silent' ? 20000 : 100);
    assert.ok(g.table.view().hostGone && g.events.includes('host-gone'), how);
    assert.equal(g.table.view().canPlay, false);
    assert.ok(g.table.startSolo());
    w.run(1500);
    const v = g.table.view();
    assert.ok(v.mode === 'solo' && !v.hostGone && v.mySeat === 0 && v.hand.length === 5);
    assert.deepEqual(plain(v.seats.map(s => s.ai)), [false, true, true, true]);
  }
});

test('online: a guest at the table rejoins when the host reopens it', () => {
  const w = world();
  const host = w.join('host'), g = w.join('g1');
  w.run(100);
  host.table.exit();
  w.run(3000);
  assert.ok(g.table.view().hostGone);
  const again = w.join('host');
  w.run(8000);
  assert.ok(!g.table.view().hostGone && g.table.view().mySeat === 1);
  assert.equal(again.table.view().seats.filter(s => !s.ai).length, 2);
});

test('solo: offline table with three regulars finishes a match and posts one score', () => {
  let time = 0;
  const timers = [], posted = [];
  const table = N.create({ rng: R.rng(5), now: () => time, post: m => posted.push(m),
    setTimeout: (fn, ms) => { const t = { at: time + ms, fn }; timers.push(t); return t; },
    clearTimeout: t => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); } });
  table.receive({ v: 1, type: 'init', game: 'liars-tavern', selfName: '小明', selfShirt: '#123456', net: null });
  table.ready();
  assert.equal(posted[0].type, 'ready');
  assert.ok(table.setMask('crow') && table.start());
  assert.equal(table.start(), false);
  assert.deepEqual(plain(table.view().seats.map(s => s.name)), ['小明', '狐狸夫人', '老船长', '乌鸦医生']);
  assert.equal(table.view().seats[0].mask, 'crow');
  for (let i = 0; i < 5000 && table.view().phase !== 'ended'; i++) {
    const v = table.view();
    if (v.canCall && (v.mustCall || v.state.pileCount > 3)) assert.ok(table.callLiar());
    else if (v.canPlay) assert.ok(table.play([v.hand[0].id]));
    timers.sort((a, b) => a.at - b.at);
    const next = timers.shift();
    time = next.at;
    next.fn();
  }
  assert.equal(table.view().phase, 'ended');
  assert.equal(posted.filter(m => m.type === 'score').length, 1);
  assert.equal(posted.filter(m => m.type === 'table_send').length, 0);
  assert.ok(table.start(), 'rematch');
  table.exit();
  assert.equal(posted.at(-1).type, 'exit');
  assert.deepEqual([0, 1, 2, 3].map(g => N.toLocalSeat(g, 2)), [2, 3, 0, 1]);
});

// ---------------------------------------------------------------- table size, chat and gaze

test('rules: 2- and 3-seat matches deal, rotate and reach one survivor', () => {
  for (const seatCount of [2, 3]) {
    for (let game = 1; game <= 100; game++) {
      const random = R.rng(game * 104729 + seatCount), s = R.create({ seatCount, rng: random });
      assert.equal(s.alive.length, seatCount);
      R.start(s);
      assert.deepEqual(plain(s.hands.map(h => h.length)), Array(seatCount).fill(5));
      for (let n = 0; s.phase !== 'ended'; n++) {
        assert.ok(n < 1000, 'match never ended');
        noLeak(s);
        if (s.phase === 'dealing') { R.beginPlay(s); continue; }
        if (s.phase === 'playing') {
          const seat = s.turn, pub = R.publicState(s);
          assert.ok(seat < seatCount && s.alive[seat]);
          const move = AI.decideAction(pub, R.privateHand(s, seat).cards, AI.PERSONALITIES[seat % 3], random);
          assert.ok(move.action === 'liar' ? R.callLiar(s, seat, s.turnId) : R.play(s, seat, move.cardIds, s.turnId));
          continue;
        }
        assert.ok(R.pullTrigger(s, s.reveal.loser));
        R.nextRound(s);
      }
      assert.equal(s.alive.filter(Boolean).length, 1);
    }
  }
});

for (const size of [2, 3]) {
  test(`online: AI backfill off seats ${size} humans ${360 / size} degrees apart and finishes`, () => {
    const w = world();
    const host = w.join('host', 'owl');
    w.run(100);
    assert.ok(host.table.view().fillAi && host.table.view().canStart, 'backfill is on by default');
    assert.ok(host.table.setFillAi(false));
    assert.equal(host.table.view().canStart, false);
    assert.equal(host.table.start(), false, 'one player cannot start without AI');
    const guests = Array.from({ length: size - 1 }, (_, i) => w.join('g' + (i + 1), 'crow'));
    w.run(100);
    assert.equal(guests[0].table.setFillAi(true), false, 'only the host switches it');
    const angles = [];
    for (const c of [host, ...guests]) {
      const v = c.table.view();
      assert.deepEqual([v.fillAi, v.seatCount, v.seats.length, v.seats.filter(s => s.ai).length], [false, size, size, 0]);
      assert.equal(v.seats[v.mySeat].local, 0);
      angles.push(v.seats.map(s => s.local * 360 / v.seatCount).sort((a, b) => a - b).join());
    }
    assert.ok(angles.every(a => a === (size === 2 ? '0,180' : '0,120,240')), angles.join(' | '));
    assert.ok(host.table.start());
    w.run(1500);
    assert.equal(guests[0].table.view().state.handCounts.length, size);
    assert.equal(host.table.setFillAi(true), false, 'locked during a match');
    checkHands(w);
    finishMatch(w);
    audit(w);
    assert.equal(w.dropped.length, 0);
    for (const c of [host, ...guests]) assert.equal(c.table.view().phase, 'ended', c.id);
  });
}

test('online: toggling AI backfill back on restores four seats on every screen', () => {
  const w = world();
  const host = w.join('host'), g = w.join('g1');
  w.run(100);
  host.table.setFillAi(false);
  w.run(100);
  assert.equal(g.table.view().seats.length, 2);
  host.table.setFillAi(true);
  w.run(100);
  assert.deepEqual([g.table.view().seats.length, g.table.view().fillAi], [4, true]);
});

const listen = (w, id, mask) => {
  const heard = [];
  const client = w.join(id, mask, { onEvent: (name, data) => { if (name === 'chat' || name === 'look') heard.push([name, plain(data)]); } });
  client.heard = name => heard.filter(e => e[0] === name).map(e => e[1]);
  return client;
};

test('online: chat is sanitized, rate limited and reaches everyone in the lobby and in a match', () => {
  const w = world();
  const host = listen(w, 'host'), g = listen(w, 'g1'), h = listen(w, 'g2');
  w.run(100);
  assert.ok(g.table.sendChat('  你\u0000好\u202e\n\n  啊  '));
  assert.equal(g.table.sendChat('太快了'), false, 'local cooldown');
  w.run(100);
  for (const c of [host, g, h]) assert.deepEqual(c.heard('chat'), [{ seat: 1, text: '你 好 啊' }], c.id);
  assert.equal(host.table.sendChat('   \n '), false);
  host.table.start();
  w.run(1500);
  assert.ok(host.table.sendChat('x'.repeat(200)));
  w.run(100);
  assert.equal(h.heard('chat').at(-1).text.length, 48);
  // The host does not trust a guest's own cleaning or pacing.
  const inject = payload => host.table.receive({ v: 1, type: 'table_recv',
    msg: { game: 'liars-tavern', from: 'g2', name: 'x', shirt: '#000000', isHost: false, payload, ts: w.now() } });
  w.run(1300);
  inject({ k: 'chat', text: '<b>' + '甲'.repeat(80), seat: 0 });
  inject({ k: 'chat', text: '连发' });
  inject({ k: 'chat', text: { no: 1 } });
  w.run(100);
  const got = g.heard('chat').filter(m => m.seat === 2);
  assert.equal(got.length, 1);
  assert.equal(Array.from(got[0].text).length, 48);
  assert.equal(w.dropped.length, 0);
});

test('online: gaze is throttled, batched and delivered without tripping the relay limit', () => {
  const w = world();
  const host = listen(w, 'host'), guests = ['g1', 'g2', 'g3'].map(id => listen(w, id));
  w.run(100);
  const g = guests[0];
  assert.equal(g.table.sendLook(0.01, 0.01), false, 'too small a turn');
  assert.ok(g.table.sendLook(9, -9));
  assert.equal(g.table.sendLook(-1, 0), false, 'throttled');
  w.run(700);
  assert.deepEqual(host.heard('look').at(-1), { seat: 1, yaw: 1.6, pitch: -0.7 });
  assert.deepEqual(guests[2].heard('look').at(-1), { seat: 1, yaw: 1.6, pitch: -0.7 });
  assert.equal(g.heard('look').length, 0, 'your own look does not come back');
  assert.ok(host.table.sendLook(-0.5, 0.2));
  w.run(700);
  assert.deepEqual(g.heard('look').at(-1), { seat: 0, yaw: -0.5, pitch: 0.2 });
  assert.equal(g.table.sendLook(NaN, 0), false);

  // Everyone swivels constantly and keeps talking through a whole match.
  host.table.start();
  for (let tick = 0; tick < 4000 && host.table.view().phase !== 'ended'; tick++) {
    for (const c of [host, ...guests]) {
      c.table.sendLook(tick % 2 ? 0.8 : -0.8, (tick % 3) * 0.1);
      if (tick % 13 === 0) { c.table.sendChat('看什么看'); c.table.sendEmote('lol'); }
    }
    if (tick % 3 === 0) humansPlay(w);
    w.run(100);
  }
  w.run(6000);
  assert.equal(host.table.view().phase, 'ended');
  assert.deepEqual(w.dropped, [], 'nothing exceeds 12 messages per 2 s');
  for (const c of guests) assert.equal(c.table.view().phase, 'ended');
  assert.ok(w.traffic.filter(m => m.to === 'g2' && m.payload.k === 'looks').length > (w.now() - 1000) / 5000,
    'heads keep turning even while everyone chatters');
  audit(w);
});

test('solo: you can talk, and a regular sometimes answers', () => {
  let time = 0;
  const timers = [], said = [];
  const table = N.create({ rng: () => 0.1, now: () => time, post() {}, onEvent: (name, data) => { if (name === 'chat') said.push(plain(data)); },
    setTimeout: (fn, ms) => { const t = { at: time + ms, fn }; timers.push(t); return t; },
    clearTimeout: t => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); } });
  table.receive({ v: 1, type: 'init', game: 'liars-tavern', net: null });
  assert.deepEqual([table.view().seatCount, table.view().fillAi, table.setFillAi(false)], [4, true, false]);
  assert.ok(table.sendChat('我这把全是真的'));
  assert.equal(table.sendLook(1, 0), false, 'nobody to show it to');
  while (said.length < 2 && time < 5000) {
    timers.sort((a, b) => a.at - b.at);
    const next = timers.shift();
    time = next.at;
    next.fn();
  }
  assert.equal(said[0].seat, 0);
  assert.ok(said[1].seat > 0 && AI.CHAT_REPLIES[AI.PERSONALITIES[said[1].seat - 1].id].includes(said[1].text));
  table.dispose();
});

// ---------------------------------------------------------------- open-mic voice

test('voice: signals are split into small parts and put back together', () => {
  const text = 'v=0\r\n' + 'a=candidate:你好😀 '.repeat(400);
  const parts = V.chunk('sdp', 'x-1', text);
  assert.ok(parts.length > 3);
  for (const p of parts) {
    assert.ok(Buffer.byteLength(p.data) <= V.PART);
    const check = P.validateClientMessage({ v: 1, type: 'table_msg', game: 'liars-tavern', to: 'g1', payload: p });
    assert.ok(check.ok, 'the relay accepts every part');
  }
  let time = 0;
  const inbox = V.assembler(() => time);
  const shuffled = [...parts].reverse();
  assert.deepEqual(shuffled.slice(0, -1).map(p => inbox.add('a', p)).filter(Boolean), []);
  assert.equal(inbox.add('b', shuffled.at(-1)), null, 'another sender cannot finish it');
  assert.equal(inbox.add('a', shuffled.at(-1)), text);
  for (const bad of [{ ...parts[0], total: 999 }, { ...parts[0], idx: -1 }, { ...parts[0], data: 'x'.repeat(901) }, null])
    assert.equal(inbox.add('a', bad), null);
});

test('voice: without browser APIs every method is a quiet no-op', async () => {
  const said = [];
  const mic = V.create({ send: () => assert.fail('nothing is sent'), onStatus: t => said.push(t), env: {} });
  mic.setPeers(['g1'], 'host');
  assert.equal(await mic.enable(), false);
  await mic.receive('g1', { k: 'rtc', kind: 'hello', sid: 'a' });
  mic.setMuted(true); mic.setDeafened(true); mic.resume(); mic.disable(); mic.close();
  assert.equal(mic.state().supported, false);
  assert.match(said[0], /麦克风/);
});

test('voice: three friends form a private mesh through the table without tripping the relay', async () => {
  const w = world();
  const made = [], mics = new Map(), spoke = new Map();
  class Peer {
    constructor() { Object.assign(this, { connectionState: 'new', iceGatheringState: 'complete', lines: [] }); made.push(this); }
    addTransceiver(_, { direction }) {
      const line = { direction, sender: { track: null, async replaceTrack(t) { this.track = t; } } };
      this.lines.push(line);
      return line;
    }
    getTransceivers() { return this.lines; }
    async createOffer() { return { type: 'offer', sdp: 'v=0\r\n' + 'a=candidate:1 1 udp 2122260223 192.0.2.1 54321 typ host\r\n'.repeat(60) }; }
    async createAnswer() { return { type: 'answer', sdp: 'v=0\r\nanswer' }; }
    async setLocalDescription(d) { this.localDescription = d; }
    async setRemoteDescription(d) {
      if (d.type === 'offer') this.addTransceiver('audio', { direction: 'recvonly' });
      this.connectionState = 'connected';
      this.ontrack?.({ streams: [{}] });
      this.onconnectionstatechange?.();
    }
    close() { this.connectionState = 'closed'; }
  }
  const stopped = [];
  const env = id => ({
    RTCPeerConnection: Peer,
    navigator: { mediaDevices: { async getUserMedia(c) {
      assert.deepEqual(plain(c), { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const track = { enabled: true, stop: () => stopped.push(id) };
      return { getTracks: () => [track], getAudioTracks: () => [track] };
    } } },
    AudioContext: class {
      createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
      createAnalyser() { return { getByteTimeDomainData: data => data.fill(200) }; }
    },
    Audio: class { play() { return Promise.resolve(); } pause() {} },
    Date: { now: w.now }, setTimeout: (fn, ms) => w.setTimeout(fn, ms), clearTimeout: w.clearTimeout,
    setInterval: fn => { const tick = () => { fn(); w.setTimeout(tick, 100); }; return w.setTimeout(tick, 100); }, clearInterval() {},
  });
  const ids = ['host', 'g1', 'g2'];
  const clients = ids.map(id => {
    let client = null;
    const mic = V.create({ env: env(id), send: (to, payload) => client.table.sendRtc(to, payload),
      onSpeaking: (who, on) => { if (on) spoke.set(id + '<' + who, true); } });
    mics.set(id, mic);
    client = w.join(id, 'fox', { onEvent: (name, data) => { if (name === 'rtc') mic.receive(data.from, data.msg); } });
    return client;
  });
  const settle = async ms => { for (let i = 0; i < ms / 100; i++) { w.run(100); await new Promise(setImmediate); } };
  await settle(300);
  for (const c of clients) {
    const v = c.table.view();
    assert.equal(v.selfId, c.id);
    mics.get(c.id).setPeers(v.seats.filter(s => !s.ai).map(s => s.peerId), v.selfId);
  }
  assert.equal(made.length, 0, 'no connections until somebody opens a mic');
  await mics.get('g2').enable();
  await settle(3000);
  assert.equal(mics.get('g2').state().connected, 2, 'the friend with the mic reaches both');
  await mics.get('g1').enable();
  await mics.get('host').enable();
  await settle(6000);
  for (const id of ids) assert.equal(mics.get(id).state().connected, 2, id);
  assert.equal(made.filter(p => p.connectionState !== 'closed').length, 6, 'one link per pair, each end');
  assert.ok(made.filter(p => p.connectionState !== 'closed').every(p => p.lines[0].sender.track), 'every open mic is sent');
  assert.ok(spoke.get('g1<self') && spoke.get('g1<host') && spoke.get('host<g2'));
  const rtc = w.traffic.filter(m => m.payload.k === 'rtc');
  assert.ok(rtc.length > 6 && rtc.every(m => m.to && m.to !== m.from));
  assert.ok(rtc.some(m => m.from === 'g1' && m.to === 'g2'), 'friends signal each other directly');
  assert.deepEqual(w.dropped, []);
  assert.equal(clients[0].table.sendRtc('stranger', { k: 'rtc', kind: 'hello' }), false);
  assert.equal(clients[0].table.sendRtc('g1', { k: 'state' }), false);
  for (const id of ids) mics.get(id).close();
  assert.deepEqual(stopped.sort(), ['g1', 'g2', 'host']);
  assert.ok(made.every(p => p.connectionState === 'closed'));
});

test('online: rtc from someone who is not seated at the table is ignored', () => {
  const w = world();
  const heard = [];
  const host = w.join('host', 'fox', { onEvent: (name, data) => { if (name === 'rtc') heard.push(data.from); } });
  w.join('g1');
  w.run(100);
  const inject = from => host.table.receive({ v: 1, type: 'table_recv',
    msg: { game: 'liars-tavern', from, name: 'x', shirt: '#000000', isHost: false, payload: { k: 'rtc', kind: 'hello', sid: 'z' }, ts: w.now() } });
  inject('stranger');
  inject('g1');
  assert.deepEqual(heard, ['g1']);
});
