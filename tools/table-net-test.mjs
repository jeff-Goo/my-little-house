// Node only: the table_msg channel — protocol validation, relay delivery, client API and
// the room.js iframe bridge.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { createRelayServer } from '../server/relay.mjs';

const read = f => readFileSync(new URL('../arcade/' + f, import.meta.url), 'utf8');
const ctx = vm.createContext({ URL });
vm.runInContext(read('net-protocol.js'), ctx);
const proto = ctx.houseNetProtocol;
const check = extra => proto.validateClientMessage({ v: 1, type: 'table_msg', game: 'liars-tavern', payload: {}, ...extra });
const plain = v => JSON.parse(JSON.stringify(v));

test('table_msg validation', () => {
  assert.equal(check({ payload: { k: 'play', cardIds: [1, 2], turnId: 3 } }).ok, true);
  assert.equal(check({}).msg.to, null);
  assert.equal(check({ to: null }).ok, true);
  assert.equal(check({ to: 'guest-1' }).msg.to, 'guest-1');
  for (const to of ['', 5, {}, 'a'.repeat(65), 'a\nb']) assert.equal(check({ to }).ok, false, String(to));
  assert.equal(check({ game: 'splash-dash' }).ok, true);
  assert.equal(check({ game: 'fire-ice' }).ok, true);
  assert.equal(check({ game: 'starlight-arena' }).ok, true);
  assert.equal(check({ game: 'no-such-game' }).ok, false);
  assert.equal(check({ game: undefined }).ok, false);
  for (const payload of [null, [], 'x', 5, undefined, new Map()]) assert.equal(check({ payload }).ok, false);

  // Serialized size counts UTF-8 bytes: {"s":""} is 8.
  assert.equal(check({ payload: { s: 'a'.repeat(2040) } }).ok, true);
  assert.equal(check({ payload: { s: 'a'.repeat(2041) } }).ok, false);
  assert.equal(check({ payload: { s: '酒'.repeat(700) } }).ok, false);

  assert.equal(check({ payload: { a: { b: { c: { d: { e: 1 } } } } } }).ok, true);        // depth 5
  assert.equal(check({ payload: { a: { b: { c: { d: { e: {} } } } } } }).ok, false);      // depth 6
  assert.equal(check({ payload: { a: [[[[[1]]]]] } }).ok, false);
  const loop = {}; loop.self = loop;
  assert.equal(check({ payload: loop }).ok, false);
  for (const n of [NaN, Infinity, -Infinity]) assert.equal(check({ payload: { n } }).ok, false);
  for (const json of ['{"__proto__":{"a":1}}', '{"a":[{"constructor":1}]}', '{"a":{"prototype":1}}'])
    assert.equal(check({ payload: JSON.parse(json) }).ok, false, json);
  for (const s of ['file:///etc/passwd', 'blob:abc', '/' + 'Users/me/x', 'C:\\x']) {
    assert.equal(check({ payload: { a: [s] } }).ok, false, s);
    assert.equal(check({ payload: { [s]: 1 } }).ok, false, s);
  }
});

const sockets = [];
async function client(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  sockets.push(ws);
  const log = [];
  let closed = false;
  ws.addEventListener('message', e => log.push(JSON.parse(String(e.data))));
  ws.addEventListener('close', () => { closed = true; });
  await new Promise((ok, fail) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', fail, { once: true }); });
  const until = async (pred, label) => {
    for (let i = 0; i < 300; i++) {
      const found = log.find(pred);
      if (found) return found;
      await new Promise(r => setTimeout(r, 10));
    }
    throw new Error('Timed out waiting for ' + label);
  };
  return {
    log, until, isClosed: () => closed, close: () => ws.close(),
    send: o => ws.send(JSON.stringify({ v: 1, ...o })),
    table: () => log.filter(m => m.type === 'table_msg'),
    // A ping round trip: everything the relay sent before the pong has arrived.
    sync: async t0 => { ws.send(JSON.stringify({ v: 1, type: 'ping', t0 })); await until(m => m.type === 'pong' && m.t0 === t0, 'pong'); },
  };
}

test('relay: private delivery, unknown target dropped, identity from the session, 12 per 2s', async () => {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 });
  const { port } = await relay.start();
  try {
    const host = await client(port);
    host.send({ type: 'create_room', name: '房主', shirt: '#e52521' });
    const room = await host.until(m => m.type === 'room_created', 'room_created');
    const join = async name => {
      const c = await client(port);
      c.send({ type: 'knock', roomId: room.roomId, inviteCode: room.inviteCode, name, shirt: '#2266ff' });
      const knock = await host.until(m => m.type === 'knock_request' && m.name === name, 'knock');
      host.send({ type: 'admit', knockId: knock.knockId });
      c.id = (await c.until(m => m.type === 'welcome', 'welcome')).peerId;
      return c;
    };
    const a = await join('甲'), b = await join('乙');
    const stranger = await client(port);
    let t = 0;
    const settle = async () => {
      for (const c of [host, a, b]) await c.sync(++t);
      await host.sync(++t); await a.sync(++t); await b.sync(++t);
    };
    const table = (from, k, extra) => from.send({ type: 'table_msg', game: 'liars-tavern', payload: { k }, ...extra });
    const kinds = c => c.table().map(m => m.payload.k);
    const clear = () => { for (const c of [host, a, b]) c.log.length = 0; };

    table(host, 'hand', { to: a.id, from: b.id, isHost: false, name: '假', shirt: '#000000' });
    await a.until(m => m.type === 'table_msg', 'private hand');
    await settle();
    assert.deepEqual(kinds(a), ['hand']);
    assert.deepEqual(kinds(b), []);
    assert.deepEqual(kinds(host), []);
    const [got] = a.table();
    assert.deepEqual([got.from, got.isHost, got.name, got.shirt], [room.peerId, true, '房主', '#e52521']);

    clear();
    table(a, 'spoof', { from: room.peerId, isHost: true, name: '房主' });
    await b.until(m => m.type === 'table_msg', 'broadcast');
    await settle();
    assert.deepEqual(kinds(a), [], 'no echo to the sender');
    for (const c of [host, b]) {
      const [m] = c.table();
      assert.deepEqual([m.from, m.isHost, m.name, m.payload.k], [a.id, false, '甲', 'spoof']);
    }

    clear();
    table(host, 'secret', { to: 'guest-gone' });
    table(host, 'secret', { to: room.peerId });       // to yourself
    table(stranger, 'outsider');
    await settle();
    for (const c of [host, a, b]) assert.deepEqual(kinds(c), [], 'unknown or own target is never broadcast');

    // Guest B's bucket is untouched: 30 in a burst, 12 get through, nobody is disconnected.
    clear();
    for (let i = 0; i < 30; i++) table(b, i);
    await b.sync(++t);
    await settle();
    assert.deepEqual(kinds(host), Array.from({ length: 12 }, (_, i) => i));
    assert.equal(a.table().length, 12);
    for (let i = 0; i < 100; i++) table(b, 'flood');
    await b.sync(++t);
    assert.ok(!b.isClosed());
    clear();
    await new Promise(r => setTimeout(r, 2100));
    table(b, 'again', { to: room.peerId });
    await host.until(m => m.type === 'table_msg', 'after the window');
    await settle();
    assert.deepEqual(kinds(a), []);
  } finally {
    for (const ws of sockets.splice(0)) ws.close();
    await relay.close();
  }
});

test('relay: fast action games get 40 per 2s beside table games 12, and 20 Hz walking is never dropped', async () => {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 });
  const { port } = await relay.start();
  try {
    const host = await client(port);
    host.send({ type: 'create_room', name: '房主', shirt: '#e52521' });
    const room = await host.until(m => m.type === 'room_created', 'room_created');
    const a = await client(port);
    a.send({ type: 'knock', roomId: room.roomId, inviteCode: room.inviteCode, name: '甲', shirt: '#2266ff' });
    const knock = await host.until(m => m.type === 'knock_request', 'knock');
    host.send({ type: 'admit', knockId: knock.knockId });
    await a.until(m => m.type === 'welcome', 'welcome');
    let t = 1000;
    const flush = async () => { await a.sync(++t); await host.sync(++t); };
    const count = game => host.table().filter(m => m.game === game).length;
    for (let i = 0; i < 15; i++) a.send({ type: 'table_msg', game: 'starlight-arena', payload: { k: 'i', d: 'AAAA' } });
    for (let i = 0; i < 15; i++) a.send({ type: 'table_msg', game: 'fire-ice', payload: { k: 'm' } });
    for (let i = 0; i < 20; i++) a.send({ type: 'table_msg', game: 'splash-dash', payload: { k: 's' } });
    for (let i = 0; i < 20; i++) a.send({ type: 'table_msg', game: 'liars-tavern', payload: { k: 'look' } });
    await flush();
    assert.equal(count('starlight-arena') + count('fire-ice') + count('splash-dash'), 40);
    assert.equal(count('liars-tavern'), 12);
    assert.ok(!a.isClosed());
    // 2 s of walking at 20 Hz plus instant start and stop messages.
    let seq = 0, sent = 0;
    const walk = moving => { sent++; a.send({ type: 'presence', seq: ++seq, room: '大厅', x: seq / 100, z: 0, yaw: 0, moving, seatId: null }); };
    walk(true);
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 50));
      walk(true);
      if (i % 13 === 6) { walk(false); walk(true); }
    }
    walk(false);
    await flush();
    assert.equal(host.log.filter(m => m.type === 'peer_presence').length, sent, 'no presence dropped');
  } finally {
    for (const ws of sockets.splice(0)) ws.close();
    await relay.close();
  }
});

test('net.js: table API offline', () => {
  const net = vm.createContext({ URL });
  vm.runInContext(read('net-protocol.js') + '\n;\n' + read('net.js'), net);
  const N = net.houseNet;
  assert.deepEqual(plain(N.getTableContext()), { online: false, isHost: false, hostId: null,
    self: { peerId: null, name: '', shirt: '' }, peers: [] });
  assert.equal(N.sendTableMsg('liars-tavern', { k: 'hello' }), false);
  for (const sub of [N.onTableMsg, N.onTableContext]) {
    const off = sub(() => {});
    assert.equal(typeof off, 'function');
    off();
  }
});

test('room.js bridge: source and game checked, unsubscribed on close', () => {
  const room = read('room.js');
  const block = room.slice(room.indexOf('function open(machine)'), room.indexOf('// ---------------------------------------------------------------- movement'));
  const on = {}, posted = [], sent = [], classes = new Set();
  const subs = { msg: new Set(), ctx: new Set() };
  const subscribe = set => fn => { set.add(fn); return () => set.delete(fn); };
  const win = { focus() {}, postMessage: m => posted.push(m) };
  const context = { online: true };
  const sandbox = vm.createContext({
    playing: false, clock: 0, musicOn: true, world: { name: '小明', shirt: '#123456' },
    player: { hidden: true, classList: {
      add: c => classes.add(c),
      toggle: (c, v) => v ? classes.add(c) : classes.delete(c), remove: c => classes.delete(c) } },
    frameEl: { contentWindow: win, src: '', addEventListener: (t, f) => { on[t] = f; } },
    document: { getElementById: () => ({ addEventListener() {} }) },
    addEventListener: (t, f) => { on[t] = f; },
    canvas: null, window: { focus() {} }, clearKeys() {}, reducedMotion: () => false,
    houseNet: { getTableContext: () => context, onTableMsg: subscribe(subs.msg), onTableContext: subscribe(subs.ctx),
      sendTableMsg: (...args) => sent.push(args) },
  });
  vm.runInContext(block, sandbox);
  const say = (data, source = win) => on.message({ data, source });
  sandbox.open({ game: { id: 'liars-tavern', title: 't', url: 'u', seamless: true } });
  on.load();
  assert.ok(classes.has('seamless'));
  assert.deepEqual(plain(posted[0]), { v: 1, type: 'init', game: 'liars-tavern', muted: false, reducedMotion: false,
    selfName: '小明', selfShirt: '#123456', net: context, parentMicOn: false });

  const out = { v: 1, type: 'table_send', game: 'liars-tavern', to: 'guest-1', payload: { k: 'hand' } };
  say(out, {});
  say({ ...out, game: 'fire-ice' });
  assert.equal(sent.length, 0);
  say(out);
  assert.deepEqual(plain(sent), [['liars-tavern', { k: 'hand' }, 'guest-1']]);

  posted.length = 0;
  for (const fn of subs.msg) { fn({ game: 'other' }); fn({ game: 'liars-tavern', from: 'x' }); }
  for (const fn of subs.ctx) fn(context);
  assert.deepEqual(plain(posted), [{ v: 1, type: 'table_recv', msg: { game: 'liars-tavern', from: 'x' } },
    { v: 1, type: 'net_ctx', net: context, parentMicOn: false }]);

  assert.ok(!classes.has('ready'));
  say({ v: 1, type: 'ready', game: 'liars-tavern' });
  assert.ok(classes.has('ready'), 'the doorway light lifts on the first frame');
  say({ v: 1, type: 'exit', game: 'liars-tavern' });
  assert.ok(!classes.has('ready') && !classes.has('seamless') && subs.msg.size === 0 && subs.ctx.size === 0);
});

test('relay: the first to sit down runs the table, without the house host, and it passes on when they go', async () => {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 });
  const { port } = await relay.start();
  try {
    const host = await client(port);
    host.send({ type: 'create_room', name: '房主', shirt: '#e52521' });
    const room = await host.until(m => m.type === 'room_created', 'room_created');
    assert.deepEqual(room.tableHosts, {});
    const join = async name => {
      const c = await client(port);
      c.send({ type: 'knock', roomId: room.roomId, inviteCode: room.inviteCode, name, shirt: '#2266ff' });
      const knock = await host.until(m => m.type === 'knock_request' && m.name === name, 'knock');
      host.send({ type: 'admit', knockId: knock.knockId });
      c.welcome = await c.until(m => m.type === 'welcome', 'welcome');
      c.id = c.welcome.peerId;
      return c;
    };
    const a = await join('甲'), b = await join('乙');
    b.send({ type: 'table_enter', game: 'fire-ice' });
    await a.until(m => m.type === 'table_host' && m.game === 'fire-ice' && m.hostId === b.id, 'B is table host');
    a.send({ type: 'table_enter', game: 'fire-ice' });
    await a.sync(1);
    b.send({ type: 'table_msg', game: 'fire-ice', payload: { k: 'start' } });
    assert.equal((await a.until(m => m.type === 'table_msg', 'from table host')).isHost, true);
    a.send({ type: 'table_msg', game: 'fire-ice', payload: { k: 'join' } });
    assert.equal((await b.until(m => m.type === 'table_msg', 'from player')).isHost, false);
    const late = await join('丙');
    assert.deepEqual(late.welcome.tableHosts, { 'fire-ice': b.id });
    b.close();
    await a.until(m => m.type === 'table_host' && m.hostId === a.id, 'A takes over');
    a.send({ type: 'table_leave', game: 'fire-ice' });
    await late.until(m => m.type === 'table_host' && m.hostId === null, 'empty table');
    // A first table_msg seats its sender, so a game that never says table_enter still has a host.
    late.send({ type: 'table_msg', game: 'splash-dash', payload: { k: 'hi' } });
    await a.until(m => m.type === 'table_host' && m.game === 'splash-dash' && m.hostId === late.id, 'auto seat');
  } finally {
    for (const ws of sockets.splice(0)) ws.close();
    await relay.close();
  }
});

test('relay: a guest works the cinema remote until the host says no', async () => {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 });
  const { port } = await relay.start();
  try {
    const host = await client(port);
    host.send({ type: 'create_room', name: '房主', shirt: '#e52521' });
    const room = await host.until(m => m.type === 'room_created', 'room_created');
    const a = await client(port);
    a.send({ type: 'knock', roomId: room.roomId, inviteCode: room.inviteCode, name: '甲', shirt: '#2266ff' });
    const knock = await host.until(m => m.type === 'knock_request', 'knock');
    host.send({ type: 'admit', knockId: knock.knockId });
    const me = (await a.until(m => m.type === 'welcome', 'welcome')).peerId;
    const state = { type: 'cinema_state', mode: 'site', src: 'https://vimeo.com/123456', title: 'x', playing: true, pos: 3, rate: 1 };
    a.send(state);
    const got = (await host.until(m => m.type === 'cinema_sync', 'host hears the guest')).cinema;
    assert.deepEqual([got.controllerId, got.controllerName, got.revision], [me, '甲', 1]);
    a.send({ ...state, mode: 'none', src: '' });
    host.send({ type: 'cinema_control_policy', allowGuests: false });
    await a.until(m => m.type === 'cinema_control' && m.allowGuests === false, 'policy');
    host.log.length = 0;
    a.send(state);
    await a.sync(2); await host.sync(3);
    assert.equal(host.log.filter(m => m.type === 'cinema_sync').length, 0);
  } finally {
    for (const ws of sockets.splice(0)) ws.close();
    await relay.close();
  }
});
