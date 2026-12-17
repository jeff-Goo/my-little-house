#!/usr/bin/env node
/**
 * Cowork chat bus and stream pipe.
 * - Serializes paired appends to live-chat.jsonl + live-chat.md (and stream files)
 * - Rejects symlink escapes via O_NOFOLLOW + containment checks
 * - Redacts privacy-sensitive patterns in pipe stream logs & status details
 * - Tracks per-agent status atomically in status/<agent>.json
 * Pure Node 22+ ESM, zero external dependencies.
 */
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import {
  assertContainedDir,
  assertNoSymlinkPath,
  assertWithinDir,
  atomicWriteFile,
  findRepoRoot,
  getRunPaths,
  isMainModule,
  openContainedFile,
  resolveRunDir,
  validateAgentId,
  withFileLock,
} from './lib/paths.mjs';
import { redactText } from './privacy-scan.mjs';

const ROLE_NAMES = {
  claude: 'Claude Code',
  codex: 'Codex CLI',
  deepseek: 'DeepSeek',
  antigravity: 'Antigravity',
  user: '用户',
  system: '系统播报',
};

const MD_HEADER = '# 三方实时协作对话流 (Cowork live chat)\n\n';
const NO_TERMINAL = 'stream ended without terminal completion event';
const APPEND_FLAGS = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_APPEND;

const roleName = (id) => (Object.hasOwn(ROLE_NAMES, id) ? ROLE_NAMES[id] : id);
const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

function fmtTime(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : `${d.toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

/** Repo-relative path when inside the repo, otherwise only the file name. */
function safeSource(source, repoRoot) {
  const s = String(source || '');
  if (!s) return '';
  const risky = path.isAbsolute(s) || path.win32.isAbsolute(s) || s.startsWith('~') || s.split(/[/\\]/).includes('..');
  if (!risky) return s;
  if (s.startsWith('~') || (!path.isAbsolute(s) && path.win32.isAbsolute(s))) return path.win32.basename(s);
  const abs = path.resolve(s);
  try {
    const rel = path.relative(assertWithinDir(repoRoot, repoRoot), assertWithinDir(repoRoot, abs));
    if (rel) return rel.split(path.sep).join('/');
  } catch {}
  return path.basename(abs);
}

function safeAppendContained(rootDir, filePath, content) {
  const fd = openContainedFile(rootDir, filePath, APPEND_FLAGS);
  try {
    fs.writeFileSync(fd, content, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

export function renderMarkdownEntry(entry) {
  const to = entry.to === 'all' ? '全体' : roleName(entry.to);
  return [
    `### [${fmtTime(entry.ts)}] ${roleName(entry.from)} → ${to}${entry.title ? ` · ${entry.title}` : ''}`,
    `> 阶段：\`${entry.phase}\` ｜ 类型：\`${entry.kind}\`${entry.source ? ` ｜ 源文件：\`${entry.source}\`` : ''}`,
    '',
    ...(entry.zh ? [`**中文导读**：${entry.zh}`, ''] : []),
    entry.body ?? '',
    '',
    '---',
    '',
    '',
  ].join('\n');
}

export function postMessage(runDir, msg, { repoRoot } = {}) {
  const paths = getRunPaths(runDir);
  fs.mkdirSync(paths.root, { recursive: true });
  const entry = {
    id: msg.id || newId(),
    ts: msg.ts || new Date().toISOString(),
    from: msg.from || 'system',
    to: msg.to || 'all',
    phase: msg.phase || 'general',
    kind: msg.kind || 'message', // prompt | reply | review | decision | note | alert
    title: msg.title || '',
    zh: String(msg.zh || '').trim(),
    body: String(msg.body || '').trim(),
    source: safeSource(msg.source, repoRoot || findRepoRoot()),
    meta: msg.meta || {},
  };

  const lockDir = path.join(paths.root, '.bus.lock');
  withFileLock(lockDir, () => {
    safeAppendContained(paths.root, paths.chatJsonl, `${JSON.stringify(entry)}\n`);
    const mdFd = openContainedFile(paths.root, paths.chatMd, APPEND_FLAGS);
    try {
      const st = fs.fstatSync(mdFd);
      const prefix = st.size === 0 ? MD_HEADER : '';
      fs.writeFileSync(mdFd, prefix + renderMarkdownEntry(entry), 'utf8');
    } finally {
      fs.closeSync(mdFd);
    }
  });
  return entry;
}

export function updateStatus(runDir, agent, state, detail = '', phase = '') {
  validateAgentId(agent);
  const paths = getRunPaths(runDir);
  fs.mkdirSync(paths.root, { recursive: true });
  assertContainedDir(paths.root, paths.statusDir);
  fs.mkdirSync(paths.statusDir, { recursive: true });
  const entry = {
    state, // idle | waiting | working | reviewing | quota_wait | done | error
    detail: String(detail || ''),
    phase: String(phase || ''),
    updatedAt: new Date().toISOString(),
  };
  const file = assertNoSymlinkPath(paths.root, path.join(paths.statusDir, `${agent}.json`));
  atomicWriteFile(file, `${JSON.stringify(entry, null, 2)}\n`);
  return entry;
}

function readContainedJsonObject(rootDir, file) {
  let fd;
  try {
    fd = openContainedFile(rootDir, file, fs.constants.O_RDONLY);
    const value = JSON.parse(fs.readFileSync(fd, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export function readAllStatus(runDir) {
  const paths = getRunPaths(runDir);
  const merged = new Map(Object.entries(readContainedJsonObject(paths.root, paths.legacyStatusJson) || {}));
  try {
    assertContainedDir(paths.root, paths.statusDir);
  } catch {
    return Object.fromEntries(merged);
  }
  let names = [];
  try {
    names = fs.readdirSync(paths.statusDir).sort();
  } catch {}
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const agent = name.slice(0, -'.json'.length);
    try {
      validateAgentId(agent);
    } catch {
      continue;
    }
    const entry = readContainedJsonObject(paths.root, path.join(paths.statusDir, name));
    if (entry) merged.set(agent, entry);
  }
  return Object.fromEntries(merged);
}

export function appendStream(runDir, ev) {
  const text = String(ev.text || '').trim();
  if (!text) return null;
  const paths = getRunPaths(runDir);
  fs.mkdirSync(paths.root, { recursive: true });
  const entry = {
    id: newId(),
    ts: ev.ts || new Date().toISOString(),
    agent: ev.agent || 'system',
    phase: ev.phase || 'general',
    kind: ev.kind || 'info', // start | thinking | tool | text | info | done | error
    text,
  };
  const lockDir = path.join(paths.root, '.stream.lock');
  withFileLock(lockDir, () => {
    safeAppendContained(paths.root, paths.streamJsonl, `${JSON.stringify(entry)}\n`);
    safeAppendContained(
      paths.root,
      paths.streamLog,
      `[${fmtTime(entry.ts)}] [${roleName(entry.agent)} · ${entry.phase}] (${entry.kind}) ${text.replace(/\s*[\r\n]+\s*/g, ' ')}\n`,
    );
  });
  return entry;
}

const errorEvent = (obj) => ({
  kind: 'error',
  text: `异常：${redactText(String(obj.message?.message || obj.message || obj.error?.message || JSON.stringify(obj))).slice(0, 180)}`,
});

export function summarizeCodexLine(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (obj.type === 'error' || obj.type === 'turn.failed' || obj.is_error === true) return errorEvent(obj);
  if (obj.type === 'thread.started') {
    return { kind: 'start', text: `已启动独立会话 (${String(obj.thread_id || 'new').slice(0, 8)})` };
  }
  if (obj.type === 'turn.started') return { kind: 'thinking', text: '开始新一轮分析与推理...' };
  const it = obj.item;
  if (obj.type === 'item.started' && it) {
    if (it.type === 'command_execution') return { kind: 'tool', text: `执行命令：${redactText(String(it.command || '')).slice(0, 140)}` };
    if (it.type === 'file_change') return { kind: 'tool', text: `修改文件：${redactText(JSON.stringify(it.changes || '')).slice(0, 140)}` };
  }
  if (obj.type === 'item.completed' && it) {
    if (it.type === 'agent_message' && it.text) return { kind: 'text', text: redactText(String(it.text)).slice(0, 320) };
    if (it.type === 'reasoning' && it.text) return { kind: 'thinking', text: redactText(String(it.text)).slice(0, 220) };
    if (it.type === 'command_execution') {
      return { kind: 'tool', text: `命令完成 (exit=${it.exit_code ?? 0})：${redactText(String(it.command || '')).slice(0, 100)}` };
    }
    if (it.type === 'file_change') {
      const files = Array.isArray(it.changes) ? it.changes.map((c) => c?.path).join(', ') : '';
      return { kind: 'tool', text: `文件变更完成：${redactText(files).slice(0, 160)}` };
    }
  }
  if (obj.type === 'turn.completed') {
    const u = obj.usage || {};
    return { kind: 'done', text: `本轮完成（输入 ${u.input_tokens || 0} / 输出 ${u.output_tokens || 0} tokens）` };
  }
  return null;
}

export function summarizeClaudeLine(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (obj.type === 'result') {
    const ms = obj.duration_ms ? `${Math.round(obj.duration_ms / 1000)}s` : '';
    if (obj.is_error) return { kind: 'error', text: `返回错误 (${ms})：${redactText(String(obj.result || obj.subtype || '')).slice(0, 200)}` };
    return { kind: 'done', text: `本轮完成 (${ms})：${redactText(String(obj.result || '')).slice(0, 240)}` };
  }
  if (obj.type === 'error' || obj.type === 'turn.failed' || obj.is_error === true) return errorEvent(obj);
  if (obj.type === 'system' && obj.subtype === 'init') {
    return { kind: 'start', text: `已启动独立会话 (${String(obj.session_id || '').slice(0, 8)} · ${obj.model || 'claude'})` };
  }
  if (obj.type === 'assistant' && Array.isArray(obj.message?.content)) {
    const out = [];
    for (const b of obj.message.content) {
      if (b?.type === 'text' && b.text) out.push({ kind: 'text', text: redactText(String(b.text)).slice(0, 320) });
      if (b?.type === 'tool_use') {
        const arg = b.input?.file_path || b.input?.path || b.input?.command || b.input?.pattern || '';
        out.push({ kind: 'tool', text: `调用 ${b.name}${arg ? `：${redactText(String(arg)).slice(0, 120)}` : ''}` });
      }
    }
    return out.length ? out : null;
  }
  return null;
}

async function runPipe(runDir, { agent, phase, raw }) {
  const summarize = agent === 'claude' ? summarizeClaudeLine : summarizeCodexLine;
  let rawFd = null;
  let succeeded = false;
  let lastSuccessDetail = 'completed';
  let failure = null;

  const onSignal = (signal) => {
    try {
      updateStatus(runDir, agent, 'error', `interrupted by ${signal}`, phase);
    } finally {
      process.exit(1);
    }
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let obj = null;
    try {
      obj = JSON.parse(trimmed);
    } catch {}
    if (!obj || typeof obj !== 'object') {
      appendStream(runDir, { agent, phase, kind: 'info', text: redactText(trimmed).slice(0, 220) });
      return;
    }

    // A new turn invalidates an earlier completion: it has to complete too.
    if (obj.type === 'turn.started' || (obj.type === 'system' && obj.subtype === 'init')) succeeded = false;
    const isError = obj.is_error === true || obj.type === 'error' || obj.type === 'turn.failed';
    const isSuccess = !isError && (agent === 'claude' ? obj.type === 'result' && !obj.is_error : obj.type === 'turn.completed');

    let events = null;
    try {
      events = summarize(obj);
    } catch {}
    const list = Array.isArray(events) ? events : events ? [events] : [];
    for (const item of list) appendStream(runDir, { agent, phase, kind: item.kind, text: item.text });

    const last = list.at(-1);
    const detail = redactText(String(last?.text || '')).slice(0, 80);
    if (isError || last?.kind === 'error') {
      failure = detail || 'agent reported an error';
      updateStatus(runDir, agent, 'error', failure, phase);
    } else if (isSuccess) {
      succeeded = true;
      lastSuccessDetail = detail || 'completed';
      if (!failure) updateStatus(runDir, agent, 'idle', lastSuccessDetail, phase);
    } else if (!failure && ['tool', 'thinking', 'text'].includes(last?.kind)) {
      updateStatus(runDir, agent, 'working', detail, phase);
    }
  };

  try {
    updateStatus(runDir, agent, 'working', `正在执行 ${phase} ...`, phase);
    appendStream(runDir, { agent, phase, kind: 'start', text: `开始实时流监听 (${phase})` });

    if (raw) {
      const rawPath = path.resolve(raw);
      try {
        if (fs.lstatSync(rawPath).isSymbolicLink()) {
          throw new Error('Refusing symlink --raw target');
        }
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
      rawFd = fs.openSync(rawPath, APPEND_FLAGS | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
    }

    const decoder = new StringDecoder('utf8');
    let pending = '';
    for await (const chunk of process.stdin) {
      if (rawFd !== null) fs.writeFileSync(rawFd, chunk);
      pending += decoder.write(chunk);
      const lines = pending.split('\n');
      pending = lines.pop();
      lines.forEach(handleLine);
    }
    handleLine(pending + decoder.end());

    // Finalize terminal status explicitly at EOF.
    if (failure) {
      const msg = succeeded ? failure : `${failure} (${NO_TERMINAL})`;
      updateStatus(runDir, agent, 'error', msg.slice(0, 120), phase);
    } else if (!succeeded) {
      failure = NO_TERMINAL;
      appendStream(runDir, { agent, phase, kind: 'error', text: NO_TERMINAL });
      updateStatus(runDir, agent, 'error', NO_TERMINAL, phase);
    } else {
      updateStatus(runDir, agent, 'idle', lastSuccessDetail, phase);
    }
  } catch (err) {
    updateStatus(runDir, agent, 'error', redactText(`pipe failed: ${err.code || err.message}`).slice(0, 80), phase);
    throw err;
  } finally {
    if (rawFd !== null) fs.closeSync(rawFd);
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
  }
  return failure ? 1 : 0;
}

const USAGE = `Usage: chat-bus.mjs <post|status|stream|pipe> [--run <dir-or-id>] [options]
  post   --from --to --phase --kind --title --zh --source (--body | --text | --file)
  status --agent <id> --state <str> [--detail] [--phase]
  stream --agent <id> [--phase] [--kind] --text <str>
  pipe   --agent <claude|codex> [--phase] [--raw <path>]`;

const FLAGS = {
  post: ['from', 'to', 'phase', 'kind', 'title', 'zh', 'source', 'body', 'text', 'file'],
  status: ['agent', 'state', 'detail', 'phase'],
  stream: ['agent', 'phase', 'kind', 'text'],
  pipe: ['agent', 'phase', 'raw'],
};

class UsageError extends Error {}

/** Every flag takes a value, so values that begin with "--" survive. */
function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  if (!Object.hasOwn(FLAGS, cmd ?? '')) throw new UsageError(USAGE);
  const args = {};
  for (let i = 0; i < rest.length; i++) {
    const match = /^--([a-z]+)(?:=([\s\S]*))?$/.exec(rest[i]);
    if (!match || !(match[1] === 'run' || FLAGS[cmd].includes(match[1]))) {
      throw new UsageError(`Unknown argument for ${cmd}: ${rest[i].slice(0, 40)}\n${USAGE}`);
    }
    const value = match[2] ?? rest[++i];
    if (value === undefined) throw new UsageError(`Missing value for --${match[1]}`);
    args[match[1]] = value;
  }
  return { cmd, args };
}

function usage(fn) {
  try {
    return fn();
  } catch (err) {
    throw new UsageError(err.message);
  }
}

async function main(argv) {
  const { cmd, args } = parseArgs(argv);
  if (cmd === 'post' && ['body', 'text', 'file'].filter((k) => args[k] !== undefined).length > 1) {
    throw new UsageError('--body, --text and --file are mutually exclusive');
  }
  if (cmd === 'status') {
    if (args.state === undefined) throw new UsageError('status requires --agent and --state');
    usage(() => validateAgentId(args.agent));
  }
  if (cmd === 'stream') {
    usage(() => validateAgentId(args.agent));
    if (!args.text || !args.text.trim()) throw new UsageError('stream requires non-empty --text');
  }
  if (cmd === 'pipe' && args.agent !== 'claude' && args.agent !== 'codex') {
    throw new UsageError('pipe requires --agent claude|codex');
  }
  const runDir = usage(() => resolveRunDir({ runArg: args.run }));

  if (cmd === 'post') {
    const repoRoot = findRepoRoot();
    const fromFile = args.file !== undefined;
    const body = fromFile ? usage(() => fs.readFileSync(args.file, 'utf8')) : (args.body ?? args.text ?? '');
    const source = args.source ?? (fromFile ? path.resolve(args.file) : '');
    const entry = postMessage(runDir, { ...args, body, source }, { repoRoot });
    console.log(JSON.stringify({ ok: true, id: entry.id }));
  } else if (cmd === 'status') {
    updateStatus(runDir, args.agent, args.state, args.detail, args.phase);
    console.log(JSON.stringify({ ok: true }));
  } else if (cmd === 'stream') {
    appendStream(runDir, args);
    console.log(JSON.stringify({ ok: true }));
  } else {
    process.exitCode = await runPipe(runDir, { agent: args.agent, phase: args.phase || 'general', raw: args.raw });
  }
}

if (isMainModule(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exitCode = err instanceof UsageError ? 2 : 1;
  });
}
