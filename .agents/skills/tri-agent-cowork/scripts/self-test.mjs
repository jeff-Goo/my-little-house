#!/usr/bin/env node
/**
 * Self-contained synthetic test suite for tri-agent-cowork.
 * Never invokes real Claude or Codex CLIs, never makes external network calls,
 * and strips inherited GIT_* env vars so git hooks cannot leak into real repos.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  assertWithinDir,
  atomicWriteFile,
  getRunPaths,
  isMainModule,
  resolveRunDir,
  validateRunId,
} from './lib/paths.mjs';
import { postMessage, readAllStatus } from './chat-bus.mjs';
import { createMonitorServer } from './monitor-server.mjs';
import { detectAgentBinaries, initRun } from './cowork-init.mjs';
import { scanFiles, scanStaged, scanText } from './privacy-scan.mjs';

const scripts = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.dirname(scripts);

function cleanGitEnv() {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('GIT_')) delete process.env[key];
  }
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  process.env.GIT_CONFIG_GLOBAL = os.devNull;
}

function cli(script, args, options = {}) {
  const result = spawnSync(process.execPath, [path.join(scripts, script), ...args], {
    encoding: 'utf8',
    timeout: 10_000,
    ...options,
  });
  if (result.error) throw result.error;
  assert.equal(result.signal, null);
  return result;
}

function git(cwd, ...args) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: 10_000,
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function makeRepo(parent, name, ignored = false) {
  const repo = path.join(parent, name);
  fs.mkdirSync(repo);
  git(repo, 'init', '-q');
  if (ignored) {
    fs.writeFileSync(path.join(repo, '.gitignore'), '.cowork-runs/\n');
    git(repo, 'add', '.gitignore');
  }
  git(
    repo,
    '-c',
    'user.name=Self Test',
    '-c',
    'user.email=test@' + 'example.com',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'Fixture',
    '--allow-empty',
  );
  return repo;
}

function testPaths(temp) {
  assert.equal(validateRunId('run-1.alpha_2'), 'run-1.alpha_2');
  for (const id of ['', '.', '..', 'a..b', '../escape', 'a/b', '.hidden', 'a'.repeat(65), 'current', 'CURRENT']) {
    assert.throws(() => validateRunId(id));
  }

  const probe = path.join(temp, 'probe 空 白.mjs');
  const alias = path.join(temp, 'probe alias.mjs');
  const moduleUrl = new URL('./lib/paths.mjs', import.meta.url).href;
  fs.writeFileSync(
    probe,
    'import { isMainModule } from ' + JSON.stringify(moduleUrl) + ';\nconsole.log(isMainModule(import.meta.url));\n',
  );
  fs.symlinkSync(probe, alias);
  for (const script of [probe, alias]) {
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 10_000 });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'true');
  }
  assert.equal(isMainModule(import.meta.url, probe), false);

  const repo = makeRepo(temp, 'paths');
  const root = path.join(repo, '.cowork-runs');
  const pointer = path.join(root, 'current');
  const run = path.join(root, 'run-one');
  const envRun = path.join(root, 'run-two');
  const pointerRun = path.join(root, 'nested', 'run-three');
  for (const dir of [run, envRun, pointerRun]) fs.mkdirSync(dir, { recursive: true });
  atomicWriteFile(pointer, 'nested/run-three\nignored line\n');
  const env = { COWORK_RUN_DIR: envRun };
  assert.equal(resolveRunDir({ runArg: 'run-one', env, cwd: repo }), fs.realpathSync(run));
  assert.equal(resolveRunDir({ env, cwd: repo }), fs.realpathSync(envRun));
  assert.equal(resolveRunDir({ env: {}, cwd: repo }), fs.realpathSync(pointerRun));
  atomicWriteFile(pointer, 'missing\n');
  assert.throws(() => resolveRunDir({ env: {}, cwd: repo }));

  fs.symlinkSync(temp, path.join(root, 'escape'), 'dir');
  assert.throws(() => assertWithinDir(root, path.join(root, 'escape', 'new')));

  // Symlinked .cowork-runs directory must be rejected (Codex M1)
  const symlinkRepo = makeRepo(temp, 'symlink-runs-repo');
  const externalDir = path.join(temp, 'external-runs');
  fs.mkdirSync(path.join(externalDir, 'ext-run'), { recursive: true });
  fs.symlinkSync(externalDir, path.join(symlinkRepo, '.cowork-runs'), 'dir');
  assert.throws(() => resolveRunDir({ runArg: 'ext-run', cwd: symlinkRepo }));

  const atomicFile = path.join(run, 'nested', 'atomic.txt');
  atomicWriteFile(atomicFile, 'first');
  atomicWriteFile(atomicFile, 'second');
  assert.equal(fs.readFileSync(atomicFile, 'utf8'), 'second');
  assert.deepEqual(fs.readdirSync(path.dirname(atomicFile)), ['atomic.txt']);
}

function testInit(temp) {
  const repo = makeRepo(temp, 'ignored', true);
  const result = initRun({ runId: 'first', repoRoot: repo });
  const root = path.join(repo, '.cowork-runs');
  const pointer = path.join(root, 'current');
  assert.equal(result.ok, true);
  assert.equal(result.runDir, path.join(root, 'first'));
  assert.equal(result.baseSha, git(repo, 'rev-parse', 'HEAD'));
  assert.equal(result.gitignoreOk, true);
  assert.deepEqual(result.trackedUnderCoworkRuns, []);
  for (const dir of ['copies', 'agents', 'review', 'evidence', 'status']) {
    assert.ok(fs.statSync(path.join(result.runDir, dir)).isDirectory());
  }
  for (const file of ['brief.md', 'contracts.md', 'handoff.md']) {
    const content = fs.readFileSync(path.join(result.runDir, file), 'utf8');
    assert.ok(content.includes(result.baseSha));
    assert.match(content, /\bfirst\b/);
    assert.match(content, /\d{4}-\d{2}-\d{2}/);
  }
  assert.equal(fs.readFileSync(pointer, 'utf8'), 'first\n');
  assert.deepEqual(fs.readdirSync(root).sort(), ['current', 'first']);
  const oldPointer = fs.openSync(pointer, 'r');
  try {
    initRun({ runId: 'second', repoRoot: repo });
    assert.equal(fs.readFileSync(oldPointer, 'utf8'), 'first\n');
    assert.equal(fs.readFileSync(pointer, 'utf8'), 'second\n');
  } finally {
    fs.closeSync(oldPointer);
  }

  // Reject duplicates, traversal, reserved names (current/CURRENT), missing repo, bad config
  assert.throws(() => initRun({ runId: 'first', repoRoot: repo }));
  assert.throws(() => initRun({ runId: '../escape', repoRoot: repo }));
  assert.throws(() => initRun({ runId: 'current', repoRoot: repo, setCurrent: false }));
  assert.throws(() => initRun({ runId: 'CURRENT', repoRoot: repo, setCurrent: false }));
  assert.throws(() => initRun({ runId: 'missing-repo-run', repoRoot: path.join(temp, 'no-such-repo') }));
  assert.ok(!fs.existsSync(path.join(temp, 'no-such-repo')));

  const badCfg = path.join(repo, 'bad.json');
  fs.writeFileSync(badCfg, '{not-json');
  assert.throws(() => initRun({ runId: 'bad-cfg-run', repoRoot: repo, configPath: badCfg }));
  assert.throws(() => initRun({ runId: 'missing-cfg-run', repoRoot: repo, configPath: path.join(repo, 'missing.json') }));

  const runCli = (...args) => cli('cowork-init.mjs', args, { cwd: repo });
  const third = runCli('third', '--repo', repo, '--no-set-current');
  assert.equal(third.status, 0, third.stderr);
  assert.equal(JSON.parse(third.stdout).runId, 'third');
  assert.equal(fs.readFileSync(pointer, 'utf8'), 'second\n');
  assert.equal(runCli('first', '--repo', repo).status, 1);
  assert.equal(runCli('../escape', '--repo', repo).status, 1);
  assert.equal(runCli('--repo', repo).status, 2);

  const unignored = makeRepo(temp, 'unignored');
  const tracked = path.join(unignored, '.cowork-runs', 'tracked.txt');
  fs.mkdirSync(path.dirname(tracked));
  fs.writeFileSync(tracked, 'tracked');
  git(unignored, 'add', '.cowork-runs/tracked.txt');
  const other = initRun({ runId: 'plain', repoRoot: unignored, setCurrent: false });
  assert.equal(other.gitignoreOk, false);
  assert.deepEqual(other.trackedUnderCoworkRuns, ['.cowork-runs/tracked.txt']);
  assert.ok(!fs.existsSync(path.join(unignored, '.cowork-runs', 'current')));

  // Test shipped config.example.json schema (`binaries.<agent>.override` + tilde expansion)
  const exampleConfig = JSON.parse(fs.readFileSync(path.join(skillRoot, 'config.example.json'), 'utf8'));
  const fakeHome = path.join(temp, 'fake-home');
  const binDir = path.join(fakeHome, 'custom-bin');
  fs.mkdirSync(binDir, { recursive: true });
  const syntheticClaude = path.join(binDir, 'claude-fake');
  const syntheticCodex = path.join(binDir, 'codex-fake');
  fs.writeFileSync(syntheticClaude, '', { mode: 0o755 });
  fs.writeFileSync(syntheticCodex, '', { mode: 0o755 });
  exampleConfig.binaries.claude.override = '~/custom-bin/claude-fake';
  exampleConfig.binaries.codex.override = syntheticCodex;
  const patchedCfg = path.join(repo, 'config.patched.json');
  fs.writeFileSync(patchedCfg, JSON.stringify(exampleConfig));
  const env = { HOME: fakeHome, USERPROFILE: fakeHome, PATH: '', CLAUDE_BIN: path.join(repo, 'missing') };
  const detected = detectAgentBinaries({ env, configPath: patchedCfg });
  assert.equal(detected.claude.found, true);
  assert.equal(detected.claude.source, 'config');
  assert.equal(detected.claude.path, syntheticClaude);
  assert.equal(detected.codex.found, true);
  assert.equal(detected.codex.path, syntheticCodex);
  assert.equal(detectAgentBinaries({ env }).claude.found, false);
  assert.equal(detectAgentBinaries({ env: { ...env, CLAUDE_BIN: syntheticClaude } }).claude.path, syntheticClaude);
}

function post(cliRun, ...payload) {
  return cliRun('post', '--from', 'claude', '--to', 'codex', '--phase', 'test', '--kind', 'note', '--title', 'Fixture', ...payload);
}

function chatFixture(temp, name) {
  const repo = makeRepo(temp, name);
  const { runDir } = initRun({ runId: 'fixture', repoRoot: repo, setCurrent: false });
  const run = (...args) => cli('chat-bus.mjs', [args[0], '--run', runDir, ...args.slice(1)], { cwd: repo });
  return { repo, runDir, run, paths: getRunPaths(runDir) };
}

async function testChat(temp) {
  const { repo, runDir, run, paths } = chatFixture(temp, 'chat');
  const inRepo = path.join(repo, 'fixture.txt');
  const outside = path.join(temp, 'outside.txt');
  fs.writeFileSync(inRepo, 'file payload');
  fs.writeFileSync(outside, 'outside payload');
  for (const args of [
    ['--body', 'body payload'],
    ['--text', 'text payload'],
    ['--file', inRepo],
    ['--file', outside],
  ]) {
    const result = post(run, ...args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).ok, true);
  }
  for (const payloads of [
    ['--body', 'a', '--text', 'b'],
    ['--body', 'a', '--file', inRepo],
    ['--text', 'b', '--file', inRepo],
  ]) {
    const result = post(run, ...payloads);
    assert.equal(result.status, 2);
    assert.ok(result.stderr.trim());
  }
  const jsonl = fs.readFileSync(paths.chatJsonl, 'utf8');
  const entries = jsonl.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(entries.length, 4);
  assert.equal(entries[2].source, 'fixture.txt');
  assert.equal(entries[3].source, 'outside.txt');
  assert.ok(!jsonl.includes(temp));
  const markdown = fs.readFileSync(paths.chatMd, 'utf8');
  for (const payload of ['body payload', 'text payload', 'file payload', 'outside payload']) {
    assert.ok(markdown.includes(payload));
  }

  // Concurrent posts stay paired and well-formed (Codex M7)
  await Promise.all(
    Array.from({ length: 6 }, (_, i) => (async () => {
      const child = spawn(
        process.execPath,
        [path.join(scripts, 'chat-bus.mjs'), 'post', '--run', runDir, '--from', 'claude', '--to', 'all', '--phase', 'race', '--body', `msg-${i}`],
        { cwd: repo, stdio: 'ignore', timeout: 10_000 },
      );
      const [code] = await once(child, 'close');
      assert.equal(code, 0);
    })()),
  );
  const allEntries = fs.readFileSync(paths.chatJsonl, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(allEntries.length, 10);

  // Symlink escape on write rejected (Codex B1)
  const symFix = chatFixture(temp, 'chat-symlink');
  const victim = path.join(temp, 'victim.txt');
  fs.writeFileSync(victim, 'untouched');
  fs.symlinkSync(victim, symFix.paths.chatJsonl);
  assert.throws(() => postMessage(symFix.runDir, { from: 'claude', to: 'all', body: 'evil' }));
  assert.equal(fs.readFileSync(victim, 'utf8'), 'untouched');

  // Concurrent per-agent status updates
  const agents = ['agent0', 'agent1', 'agent2', 'agent3', 'agent4', 'agent5'];
  await Promise.all(
    agents.map(async (agent) => {
      const child = spawn(
        process.execPath,
        [path.join(scripts, 'chat-bus.mjs'), 'status', '--run', runDir, '--agent', agent, '--state', 'working', '--detail', agent],
        { cwd: repo, stdio: 'ignore', timeout: 10_000 },
      );
      const [code] = await once(child, 'close');
      assert.equal(code, 0);
    }),
  );
  fs.writeFileSync(paths.legacyStatusJson, JSON.stringify({ legacy: { state: 'idle' }, agent0: { state: 'error' } }));
  const status = readAllStatus(runDir);
  assert.equal(status.legacy.state, 'idle');
  for (const agent of agents) assert.equal(status[agent].state, 'working');

  // Stream validation (Codex m3)
  assert.equal(run('stream', '--agent', 'codex', '--phase', 'test').status, 2);
  assert.equal(run('stream', '--text', 'missing agent').status, 2);
  const stream = run('stream', '--agent', 'codex', '--phase', 'test', '--kind', 'log', '--text', 'stream entry');
  assert.equal(stream.status, 0, stream.stderr);
  assert.equal(JSON.parse(stream.stdout).ok, true);
  assert.ok(fs.readFileSync(paths.streamJsonl, 'utf8').includes('stream entry'));

  // Pipe: normal, error, trailing non-terminal after completion (Codex m1), privacy redaction (Codex M2), split UTF-8 chunks
  const fakeSecret = 'sk-' + 'Z'.repeat(24);
  for (const [agent, success, failure, trailing] of [
    [
      'claude',
      { type: 'result', is_error: false, result: 'done ' + fakeSecret },
      { type: 'result', is_error: true, result: 'boom' },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'trailing note' }] } },
    ],
    [
      'codex',
      { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 2 } },
      { type: 'turn.failed', message: 'boom ' + fakeSecret },
      { type: 'item.completed', item: { type: 'agent_message', text: 'trailing note ' + fakeSecret } },
    ],
  ]) {
    const runPipe = (input, ...args) =>
      cli('chat-bus.mjs', ['pipe', '--run', runDir, '--agent', agent, '--phase', 'test', ...args], { cwd: repo, input });
    const raw = path.join(repo, agent + '-raw.jsonl');
    const prefix = 'malformed ' + fakeSecret + '\n' + JSON.stringify({ type: 'unknown' }) + '\n';
    const result = runPipe(prefix + JSON.stringify(success) + '\n' + JSON.stringify(trailing), '--raw', raw);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readAllStatus(runDir)[agent].state, 'idle');
    assert.ok(fs.readFileSync(raw, 'utf8').includes('malformed'));
    // Persisted stream & status must NOT contain the secret!
    assert.ok(!fs.readFileSync(paths.streamJsonl, 'utf8').includes(fakeSecret));
    assert.ok(!fs.readFileSync(paths.streamLog, 'utf8').includes(fakeSecret));
    assert.ok(!JSON.stringify(readAllStatus(runDir)).includes(fakeSecret));

    for (const events of [[failure], [failure, success], [{ type: 'error' }], []]) {
      const input = prefix + events.map((event) => JSON.stringify(event)).join('\n');
      assert.equal(runPipe(input).status, 1);
      assert.equal(readAllStatus(runDir)[agent].state, 'error');
    }
    assert.match(readAllStatus(runDir)[agent].detail, /stream ended without terminal completion event/i);
  }

  // Pipe split UTF-8 chunks across writes
  const child = spawn(
    process.execPath,
    [path.join(scripts, 'chat-bus.mjs'), 'pipe', '--run', runDir, '--agent', 'codex', '--phase', 'chunks'],
    { cwd: repo, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const splitPayload = Buffer.from(
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '中文流测试' } }) +
      '\n' +
      JSON.stringify({ type: 'turn.completed' }) +
      '\n',
  );
  const mid = splitPayload.indexOf(Buffer.from('中')) + 1;
  child.stdin.write(splitPayload.subarray(0, mid));
  await delay(30);
  child.stdin.end(splitPayload.subarray(mid));
  const [pipeCode] = await once(child, 'close');
  assert.equal(pipeCode, 0);
  assert.ok(fs.readFileSync(paths.streamJsonl, 'utf8').includes('中文流测试'));

  // Raw-file open failure sets status error (Codex m2)
  const badRaw = cli('chat-bus.mjs', ['pipe', '--run', runDir, '--agent', 'codex', '--phase', 'rawfail', '--raw', path.join(temp, 'no-dir', 'raw.jsonl')], {
    cwd: repo,
    input: '',
  });
  assert.equal(badRaw.status, 1);
  assert.equal(readAllStatus(runDir).codex.state, 'error');
}

function request(port, route, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: route, headers, agent: false }, resolve);
    req.once('error', reject);
    req.setTimeout(8000, () => req.destroy(new Error('Monitor request timed out')));
  });
}

async function readResponse(port, route, headers) {
  const response = await request(port, route, headers);
  const chunks = [];
  for await (const chunk of response) chunks.push(chunk);
  return { status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') };
}

async function waitFor(predicate, message) {
  const deadline = Date.now() + 7000;
  while (Date.now() < deadline) {
    const result = predicate();
    if (result) return result;
    await delay(25);
  }
  assert.fail(message);
}

async function testMonitor(temp) {
  const { repo, runDir, run, paths } = chatFixture(temp, 'monitor');
  assert.equal(post(run, '--body', 'archive payload').status, 0);
  const archive = path.join(repo, 'archive.jsonl');
  fs.copyFileSync(paths.chatJsonl, archive);
  fs.truncateSync(paths.chatJsonl, 0);
  fs.truncateSync(paths.chatMd, 0);
  assert.equal(post(run, '--body', 'live payload').status, 0);
  const uiPath = path.join(repo, 'test-ui.html');
  fs.writeFileSync(uiPath, '<!doctype html><title>Monitor test</title>');

  // Factory validates port strictly (Codex M8)
  assert.throws(() => createMonitorServer({ runDir, port: '/tmp/ipc.sock' }));
  assert.throws(() => createMonitorServer({ runDir, port: 70000 }));
  assert.throws(() => createMonitorServer({ runDir, port: -1 }));

  const refused = cli('monitor-server.mjs', ['--run', runDir, '--host', '0.0.0.0', '--port', '0']);
  assert.equal(refused.status, 2);
  assert.ok(refused.stderr.trim());

  const monitor = createMonitorServer({ runDir, port: 0, archivePath: archive, uiPath });
  let events;
  try {
    await monitor.start();
    if (!monitor.server.listening) await once(monitor.server, 'listening');
    const bound = monitor.server.address();
    assert.equal(bound.address, '127.0.0.1');
    assert.ok(bound.port > 0);
    const port = bound.port;

    const page = await readResponse(port, '/');
    assert.equal(page.status, 200);
    assert.match(page.body, /Monitor test/);
    assert.equal(page.headers['x-content-type-options'], 'nosniff');
    assert.equal(page.headers['cache-control'], 'no-store');
    for (const directive of [
      "default-src 'none'",
      "style-src 'unsafe-inline'",
      "script-src 'unsafe-inline'",
      "connect-src 'self'",
      "img-src 'self' data:",
    ]) {
      assert.ok(page.headers['content-security-policy'].includes(directive));
    }

    const badHost = await readResponse(port, '/api/snapshot', { Host: 'evil' + '.com' });
    assert.equal(badHost.status, 403);
    assert.equal(badHost.headers['x-content-type-options'], 'nosniff');
    assert.equal(badHost.headers['cache-control'], 'no-store');

    const snapshot = await readResponse(port, '/api/snapshot');
    assert.equal(snapshot.status, 200);
    const live = JSON.parse(snapshot.body);
    assert.equal(live.runId, path.basename(runDir));
    assert.equal(live.channel, 'live');
    assert.equal(live.hasArchive, true);
    assert.equal(live.messages.length, 1);
    assert.ok(JSON.stringify(live.messages).includes('live payload'));

    const archived = await readResponse(port, '/api/snapshot?channel=archive');
    assert.equal(archived.status, 200);
    const replay = JSON.parse(archived.body);
    assert.equal(replay.channel, 'archive');
    assert.equal(replay.messages.length, 1);
    assert.ok(JSON.stringify(replay.messages).includes('archive payload'));

    for (const [suffix, payload] of [
      ['', 'live payload'],
      ['?channel=archive', 'archive payload'],
    ]) {
      const response = await readResponse(port, '/api/live-chat.md' + suffix);
      assert.equal(response.status, 200);
      assert.ok(response.body.includes(payload));
    }

    // Symlinked live-chat.md must NOT disclose external files (Codex B2)
    const secretOutside = path.join(temp, 'secret-outside.txt');
    fs.writeFileSync(secretOutside, 'TOP_SECRET_OUTSIDE_FILE');
    fs.unlinkSync(paths.chatMd);
    fs.symlinkSync(secretOutside, paths.chatMd);
    const leaked = await readResponse(port, '/api/live-chat.md');
    assert.equal(leaked.status, 403);
    assert.ok(!leaked.body.includes('TOP_SECRET_OUTSIDE_FILE'));
    fs.unlinkSync(paths.chatMd);

    // Fallback Markdown generation when live-chat.md is absent
    const fallbackMd = await readResponse(port, '/api/live-chat.md');
    assert.equal(fallbackMd.status, 200);
    assert.ok(fallbackMd.body.includes('live payload'));

    events = await request(port, '/api/events');
    assert.equal(events.statusCode, 200);
    assert.match(events.headers['content-type'], /^text\/event-stream/);
    let buffer = '';
    const frames = [];
    events.setEncoding('utf8');
    events.on('data', (chunk) => {
      buffer += chunk;
      const parts = buffer.split('\n\n');
      buffer = parts.pop();
      frames.push(...parts);
    });
    events.on('error', () => {});
    const message = (fragment) => frames.find((frame) => /^event:\s*message$/m.test(frame) && frame.includes(fragment));
    assert.equal(post(run, '--body', 'SSE delivery marker').status, 0);
    await waitFor(() => message('SSE delivery marker'), 'SSE did not deliver a live message');

    // Partial multi-byte UTF-8 line safety
    const entry = { ...live.messages[0], id: 'utf8-fixture', title: '字 🎈' };
    const bytes = Buffer.from(JSON.stringify(entry) + '\n');
    const splitAt = bytes.indexOf(Buffer.from('字')) + 1;
    fs.appendFileSync(paths.chatJsonl, bytes.subarray(0, splitAt));
    await delay(700);
    assert.ok(!message('utf8-fixture'), 'SSE delivered a partial line');
    fs.appendFileSync(paths.chatJsonl, bytes.subarray(splitAt));
    const frame = await waitFor(() => message('utf8-fixture'), 'SSE did not resume after the partial line');
    assert.ok(frame.includes('字 🎈'));
    assert.ok(!frame.includes('\uFFFD'));

    // Truncate-and-regrow rewrite triggers reset (Codex M3)
    const resetsBefore = frames.filter((item) => /^event:\s*reset$/m.test(item)).length;
    const rewritten = JSON.stringify({ ...live.messages[0], id: 'rewritten-bigger', body: 'X'.repeat(400) }) + '\n';
    fs.writeFileSync(paths.chatJsonl, rewritten);
    await waitFor(
      () => frames.filter((item) => /^event:\s*reset$/m.test(item)).length > resetsBefore,
      'SSE did not report truncate-and-regrow rewrite',
    );
    await waitFor(() => message('rewritten-bigger'), 'SSE did not deliver rewritten entry');
  } finally {
    events?.destroy();
    await monitor.close();
  }
}

function testPrivacy(temp) {
  const user = 'fixture' + '-account';
  const privateValues = [
    ['home-path', '/Us' + 'ers/' + user],
    ['home-path', '/ho' + 'me/' + user],
    ['home-path', 'C:' + '\\' + 'Users' + '\\' + user],
    ['home-path', 'C:' + '\\\\' + 'Users' + '\\\\' + user],
    ['home-path', '\\/' + 'Users' + '\\/' + user],
    ['home-path', '\\u002f' + 'Users' + '\\u002f' + user],
    ['private-ipv4', '10.24.' + '3.2'],
    ['private-ipv4', '172.31.' + '4.9'],
    ['private-ipv4', '192.168.' + '1.1'],
    ['private-ipv4', '100.64.' + '7.3'],
    ['private-ipv4', 'x\\n192.168.' + '2.3'],
    ['private-ipv4', 'host_10.1.' + '2.3'],
    ['tailscale-ipv6', 'FD7A:115C:' + 'A1E0::1'],
    ['email', 'fixture+' + 'user@' + 'mail.invalid'],
    ['private-key', '-----BEGIN ' + 'OPENSSH ' + 'PRIVATE KEY-----'],
    ['secret-token', 'sk-' + 'A'.repeat(20)],
    ['secret-token', 'ghp_' + 'B'.repeat(20)],
    ['secret-token', 'github_pat_' + 'C'.repeat(20)],
    ['secret-token', 'AIza' + 'D'.repeat(20)],
    ['secret-token', 'Bearer ' + 'E'.repeat(20)],
    ['secret-token', 'bearer ' + 'F'.repeat(20)],
  ];
  const cleanValues = [
    '/Users/' + '<user>',
    '/home/' + 'example',
    '`/home/' + 'example`',
    'See /home/' + 'example.',
    'C:' + '\\Users\\' + 'placeholder',
    '127.0.' + '0.1',
    '127.0.' + '1.1',
    '999.168.' + '1.1',
    '192.168.' + '1.256',
    '10.0.' + '1.2.3',
    '172.32.' + '1.2',
    '100.128.' + '1.2',
    'test@' + 'example.com',
    'test@' + 'example.org',
    'test@' + 'example.net',
    'test@' + 'localhost',
    'task-orchestration-pipeline-runner',
    'eslint@8.57.0',
    'icon@2x.png',
  ];
  const content = [...cleanValues, ...privateValues.map(([, value]) => value)].join('\n') + '\n';
  const file = 'fixture.txt';
  const expected = privateValues.map(([rule], index) => ({ file, line: cleanValues.length + index + 1, rule }));
  assert.deepEqual(scanText(content, file), expected);

  const repo = makeRepo(temp, 'privacy');
  const inputPath = path.join(repo, file);
  fs.writeFileSync(inputPath, content);
  assert.deepEqual(scanFiles([file], { cwd: repo }), { findings: expected, errors: [] });
  const scan = (args, options = {}) => cli('privacy-scan.mjs', ['--cwd', repo, ...args], options);

  function checkResult(result, code) {
    assert.equal(result.status, code, result.stderr || result.stdout);
    for (const [, value] of privateValues) {
      assert.ok(!result.stdout.includes(value), 'Scanner leaked a fixture in stdout');
      assert.ok(!result.stderr.includes(value), 'Scanner leaked a fixture in stderr');
    }
  }

  const json = scan(['--json', file]);
  checkResult(json, 1);
  assert.deepEqual(JSON.parse(json.stdout), { findings: expected, errors: [] });
  checkResult(scan([file]), 1);
  checkResult(scan(['--stdin'], { input: content }), 1);

  // UTF-16 BOM token detection & NUL binary fail-closed exit 2 (Claude B2)
  const utf16Path = path.join(repo, 'utf16.txt');
  const utf16Buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('sk-' + 'U'.repeat(20), 'utf16le')]);
  fs.writeFileSync(utf16Path, utf16Buf);
  checkResult(scan(['utf16.txt']), 1);
  const binPath = path.join(repo, 'blob.bin');
  fs.writeFileSync(binPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]));
  checkResult(scan(['blob.bin']), 2);

  // Staged scanning: blob, UTF-16, filename email, and gitlink 160000 skipped cleanly (Claude M3)
  git(repo, 'add', file);
  fs.writeFileSync(inputPath, cleanValues.join('\n'));
  assert.deepEqual(scanStaged({ cwd: repo }), { findings: expected, errors: [] });
  checkResult(scan(['--staged', '--json']), 1);
  checkResult(scan([file]), 0);

  // Clean staged + gitlink (160000) must pass with exit 0
  git(repo, 'reset', '-q');
  const subRepo = makeRepo(temp, 'submod');
  const subSha = git(subRepo, 'rev-parse', 'HEAD');
  git(repo, 'update-index', '--add', '--cacheinfo', `160000,${subSha},vendor-sub`);
  checkResult(scan(['--staged']), 0);

  // Email in staged filename is caught
  const emailName = 'notes-alice@' + 'corp.invalid.txt';
  fs.writeFileSync(path.join(repo, emailName), 'clean body\n');
  git(repo, 'add', emailName);
  const stagedNameRes = scan(['--staged', '--json']);
  assert.equal(stagedNameRes.status, 1);
  const parsedName = JSON.parse(stagedNameRes.stdout);
  assert.ok(parsedName.findings.some((f) => f.rule === 'email' && f.line === 0));
  assert.ok(!stagedNameRes.stdout.includes('alice@'));

  // Missing file exits 2
  const missing = scan(['--json', 'missing.txt']);
  checkResult(missing, 2);
  assert.equal(JSON.parse(missing.stdout).errors.length, 1);
  checkResult(cli('privacy-scan.mjs', ['--staged'], { cwd: temp }), 2);
}

async function main() {
  cleanGitEnv();
  const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cowork-self-test-'));
  const tests = [
    ['paths', testPaths],
    ['cowork-init', testInit],
    ['chat-bus', testChat],
    ['monitor-server', testMonitor],
    ['privacy-scan', testPrivacy],
  ];
  let failures = 0;
  try {
    for (const [name, test] of tests) {
      try {
        await test(temp);
        console.log('PASS %s', name);
      } catch (error) {
        failures++;
        console.error('FAIL %s\n%s', name, error.stack);
      }
    }
    console.log('%d passed, %d failed', tests.length - failures, failures);
    return Number(failures > 0);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

if (isMainModule(import.meta.url)) process.exitCode = await main();
