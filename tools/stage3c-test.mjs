// Stage 3C wiring: thrown outfits and the shared Tuanzi over the real relay, the net.js glue,
// the tavern's second-microphone guard and the Mac wall slots. node tools/stage3c-test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { createRelayServer } from '../server/relay.mjs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const NET = read('arcade/net.js');
const plain = v => JSON.parse(JSON.stringify(v));
const between = (src, from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `slice ${from} … ${to}`);
  return src.slice(a, b);
};
const protocol = (() => {
  const env = vm.createContext({ URL });
  env.window = env;
  vm.runInContext(read('arcade/net-protocol.js'), env);
  return env.houseNetProtocol;
})();
const check = m => protocol.validateClientMessage({ v: 1, ...m });

const DROP = { type: 'xmas_hat', kind: 'drop', dropId: 'abc-1', hatId: 2, room: '大厅', x: 1, y: 1.2, z: 3, vx: 1, vy: 2, vz: -1 };
const CAT = { type: 'cat_state', room: '大厅', x: 1, y: 0, z: 2, face: 0.5, petting: true };

test('protocol: hats and the cat are validated; private rooms never pass', () => {
  assert.equal(check(DROP).ok, true);
  assert.equal(check({ ...DROP, kind: 'take' }).msg.x, undefined);
  assert.equal(check({ type: 'xmas_hat', kind: 'unbox', boxId: 3, hatId: 1, room: '大厅' }).ok, true);
  for (const bad of [{ room: '日记室' }, { room: '编程室' }, { kind: 'burn' }, { hatId: 5 }, { hatId: 1.5 }, { dropId: 'a b' }, { x: NaN }])
    assert.equal(check({ ...DROP, ...bad }).ok, false, JSON.stringify(bad));
  assert.equal(check({ ...DROP, vx: 999 }).msg.vx, 9);
  assert.equal(check(CAT).ok, true);
  assert.equal(check({ ...CAT, room: '' }).ok, true);
  for (const bad of [{ room: '日记室' }, { room: '编程室' }, { x: Infinity }, { petting: 1 }])
    assert.equal(check({ ...CAT, ...bad }).ok, false, JSON.stringify(bad));
});

function client(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`), queue = [], waiting = [];
  ws.addEventListener('message', ev => {
    const msg = JSON.parse(String(ev.data)), i = waiting.findIndex(w => w.type === msg.type);
    if (i >= 0) waiting.splice(i, 1)[0].done(msg); else queue.push(msg);
  });
  return new Promise((resolve, reject) => {
    ws.addEventListener('error', reject, { once: true });
    ws.addEventListener('open', () => resolve({
      send: m => ws.send(JSON.stringify({ v: 1, ...m })),
      count: type => queue.filter(m => m.type === type).length,
      next(type) {
        const i = queue.findIndex(m => m.type === type);
        if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0]);
        return new Promise((done, fail) => {
          const timer = setTimeout(() => fail(new Error('timed out: ' + type)), 3000);
          waiting.push({ type, done: m => { clearTimeout(timer); done(m); } });
        });
      },
      close: () => ws.close(),
    }), { once: true });
  });
}

test('relay: hats reach friends who may see the hall, only the host drives the cat, floods are dropped', async () => {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 });
  const { port } = await relay.start();
  const open = [];
  try {
    const host = await client(port);
    open.push(host);
    host.send({ type: 'create_room', name: '房主', shirt: '#e52521', allowedRooms: [] });
    const created = await host.next('room_created');
    const guest = await client(port);
    open.push(guest);
    guest.send({ type: 'knock', roomId: created.roomId, inviteCode: created.inviteCode, name: '甲', shirt: '#3b82f6' });
    host.send({ type: 'admit', knockId: (await host.next('knock_request')).knockId });
    await guest.next('welcome');

    host.send(DROP);
    const hat = await guest.next('xmas_hat');
    assert.deepEqual([hat.kind, hat.dropId, hat.hatId, hat.name], ['drop', 'abc-1', 2, '房主']);
    guest.send({ ...DROP, kind: 'take' });
    assert.equal((await host.next('xmas_hat')).kind, 'take');
    host.send({ ...DROP, room: '日记室' });

    host.send(CAT);
    const cat = await guest.next('cat_state');
    assert.deepEqual([cat.room, cat.x, cat.z, cat.petting], ['大厅', 1, 2, true]);
    host.send({ ...CAT, room: '音乐室' });                 // not opened to guests
    assert.equal((await guest.next('cat_state')).room, '', 'the guest only learns to let go');
    guest.send(CAT);

    for (let i = 0; i < 60; i++) host.send(DROP);
    host.send({ type: 'ping', t0: 1 });
    await host.next('pong');
    await new Promise(done => setTimeout(done, 150));
    const got = guest.count('xmas_hat');
    assert.ok(got >= 8 && got <= 14, `rate limited, got ${got}`);
    assert.equal(host.count('cat_state'), 0, 'a guest cannot move the cat');
  } finally {
    for (const c of open) c.close();
    await relay.close();
  }
});

test('relay: the Santa ceremony is the host\'s, each box opens once, and late friends see what is left', async () => {
  const gifts = [1, 2, 3, 4].map(id => ({ id, hatId: id, spot: id - 1 }));
  assert.equal(check({ type: 'xmas_hat', kind: 'santa', gifts }).msg.count, 4);
  assert.equal(check({ type: 'xmas_hat', kind: 'reset' }).ok, true);
  for (const bad of [null, [{ id: 1, hatId: 9, spot: 0 }], [gifts[0], gifts[0]], [{ id: 1, hatId: 1, spot: 12 }]])
    assert.equal(check({ type: 'xmas_hat', kind: 'santa', gifts: bad }).ok, false, JSON.stringify(bad));
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 });
  const { port } = await relay.start();
  const open = [];
  const join = async (host, room, name) => {
    const guest = await client(port);
    open.push(guest);
    guest.send({ type: 'knock', roomId: room.roomId, inviteCode: room.inviteCode, name, shirt: '#3b82f6' });
    host.send({ type: 'admit', knockId: (await host.next('knock_request')).knockId });
    return [guest, await guest.next('welcome')];
  };
  const settle = () => new Promise(done => setTimeout(done, 120));
  const unbox = { type: 'xmas_hat', kind: 'unbox', boxId: 2, hatId: 2, room: '大厅' };
  try {
    const host = await client(port);
    open.push(host);
    host.send({ type: 'create_room', name: '房主', shirt: '#e52521', allowedRooms: [] });
    const created = await host.next('room_created');
    const [guest, first] = await join(host, created, '甲');
    assert.equal(first.xmasSanta, null);
    guest.send({ type: 'xmas_hat', kind: 'santa', gifts });
    await settle();
    assert.equal(host.count('xmas_hat'), 0, 'a guest cannot call Santa');
    host.send({ type: 'xmas_hat', kind: 'santa', gifts });
    assert.deepEqual((await guest.next('xmas_hat')).gifts, gifts);
    guest.send(unbox);
    assert.equal((await host.next('xmas_hat')).boxId, 2);
    host.send(unbox);
    await settle();
    assert.equal(guest.count('xmas_hat'), 0, 'the second press on the same box goes nowhere');
    const [, late] = await join(host, created, '乙');
    assert.deepEqual(late.xmasSanta, { gifts, opened: [2] });
    guest.send({ type: 'xmas_hat', kind: 'reset' });
    host.send({ type: 'xmas_hat', kind: 'reset' });
    assert.equal((await guest.next('xmas_hat')).kind, 'reset');
    const [, after] = await join(host, created, '丙');
    assert.equal(after.xmasSanta, null);
  } finally {
    for (const c of open) c.close();
    await relay.close();
  }
});

test('net.js: outfit events go out as `kind` and come back as `type` with the thrower name', () => {
  const sent = [], applied = [];
  const env = vm.createContext({ isOnline: () => true, protocol: () => protocol, send: m => sent.push(m), root: { houseChristmas: { applyRemoteHatEvent: e => applied.push(e) } } });
  vm.runInContext(between(NET, 'function sendXmasHat', 'let lastCatAt'), env);
  env.sendXmasHat({ type: 'drop', dropId: 'd1', hatId: 1, room: '大厅', x: 0, y: 1, z: 0, vx: 0, vy: 0, vz: 0 });
  assert.equal(sent[0].type, 'xmas_hat');
  assert.equal(sent[0].kind, 'drop');
  assert.equal(check(sent[0]).ok, true);
  assert.match(NET, /houseChristmas\?\.onHatEvent\?\.\(sendXmasHat\)/);
  assert.match(NET, /applyRemoteHatEvent\?*\.?\(\{ \.\.\.msg, type: msg\.kind, fromName/);
});

test('net.js: the host sends Tuanzi at about 4 Hz and only when something changed', () => {
  const sent = [];
  let clock = 1000, cat = { room: '大厅', x: 1, z: 2, y: 0, face: 0, petting: false };
  const env = vm.createContext({ Date: { now: () => clock }, send: m => sent.push(m) > 0, host: true, peers: new Set(['g']),
    isHost: () => env.host, protocol: () => protocol, companion: { exportState: () => ({ ...cat }) }, root: {} });
  vm.runInContext(between(NET, 'const companionApi', 'function takePostcard'), env);
  const step = ms => { clock += ms; env.tickCat(); };
  step(0); step(100); step(200); step(300);
  assert.equal(sent.length, 1, 'unchanged cat is not repeated');
  cat = { ...cat, x: 1.5 }; step(300); cat = { ...cat, x: 2 }; step(50);
  assert.equal(sent.length, 2, 'never faster than 4 Hz');
  step(250);
  assert.equal(sent.at(-1).x, 2);
  cat = { ...cat, room: '日记室' }; step(300);
  assert.deepEqual([sent.at(-1).room, sent.at(-1).x], ['', 0], 'a private room releases the guests');
  env.host = false; cat = { ...cat, room: '大厅' }; step(300);
  assert.equal(sent.length, 4);
});

test('tavern: with the house mic open, the table mic is switched off and cannot be reopened', () => {
  let on = true, disabled = 0;
  const classes = new Set(['on']);
  const env = vm.createContext({
    parentMicOn: false, mic: { state: () => ({ on }), disable: () => { on = false; disabled++; } },
    micButton: { disabled: false, textContent: '', classList: { remove: c => classes.delete(c) } },
    muteMicButton: { hidden: false },
  });
  const src = read('arcade/games/liars-tavern/main.js');
  vm.runInContext(between(src, 'function setParentMic(on)', '\n  }\n') + '\n}', env);
  env.setParentMic(true);
  assert.deepEqual([disabled, env.micButton.disabled, env.micButton.textContent, env.muteMicButton.hidden], [1, true, '🎙️ 已连入小屋语音', true]);
  env.setParentMic(false);
  assert.deepEqual([env.micButton.disabled, env.micButton.textContent], [false, '🎤 开麦']);
  assert.match(src, /setParentMic\(e\.data\.parentMicOn\)/);
});

test('Mac host: four wall owners, each with its own page slot', () => {
  const swift = read('desktop/mac/HouseDesktop.swift');
  assert.match(swift, /final class WallSlot/);
  assert.match(swift, /data\["owner"\]/);
  assert.match(swift, /"webroom"/);
  for (const [file, owner] of [['cinema', 'cinema'], ['webroom', 'webroom'], ['stereo', 'stereo'], ['study-screen', 'study']])
    assert.match(read(`arcade/${file}.js`), new RegExp(`owner: ?'${owner}'`), file);
});
