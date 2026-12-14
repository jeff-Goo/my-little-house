#!/usr/bin/env node
/**
 * Loopback-only live cowork monitor. Always binds literal 127.0.0.1.
 * Rejects non-loopback Host headers (anti-DNS-rebinding) and symlink escapes.
 * Pure Node 22+ ESM, zero external dependencies.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { getRunPaths, isMainModule, openContainedFile, resolveRunDir } from './lib/paths.mjs';
import { readAllStatus, renderMarkdownEntry } from './chat-bus.mjs';

const HOST = '127.0.0.1';
const DEFAULT_PORT = 8788;
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_UI = path.join(SCRIPT_DIR, 'monitor-ui.html');
const MAX_MESSAGES = 500;
const MAX_STREAM = 200;
const POLL_MS = 500;
const PING_MS = 20_000;
const SIGNATURE_BYTES = 64;
const READ_CHUNK_BYTES = 64 * 1024;
const MAX_POLL_BYTES = 2 * 1024 * 1024;
const MAX_CLIENT_BUFFER = 512 * 1024;
const CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:";

export function isAllowedHostHeader(hostHeader) {
  return typeof hostHeader === 'string' && /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/i.test(hostHeader);
}

function parseLines(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line);
      if (value && typeof value === 'object') out.push(value);
    } catch {}
  }
  return out;
}

function openForRead(rootDir, filePath, { contained = true } = {}) {
  if (contained) return openContainedFile(rootDir, filePath, fs.constants.O_RDONLY);
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY);
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error('Not a regular file');
    return fd;
  } catch (err) {
    fs.closeSync(fd);
    throw err;
  }
}

/** Bounded reverse-chunked reader returning up to the last `limit` parsed JSONL objects. */
function readLastJsonl(rootDir, filePath, limit, { contained = true } = {}) {
  let fd;
  try {
    fd = openForRead(rootDir, filePath, { contained });
  } catch {
    return [];
  }
  try {
    const { size } = fs.fstatSync(fd);
    if (size === 0 || limit <= 0) return [];
    let pos = size;
    let newlineCount = 0;
    const chunks = [];
    while (pos > 0 && newlineCount <= limit + 1) {
      const toRead = Math.min(READ_CHUNK_BYTES, pos);
      pos -= toRead;
      const buf = Buffer.allocUnsafe(toRead);
      const n = fs.readSync(fd, buf, 0, toRead, pos);
      const slice = buf.subarray(0, n);
      chunks.push(slice);
      for (let i = 0; i < slice.length; i++) {
        if (slice[i] === 0x0a) newlineCount++;
      }
    }
    const combined = Buffer.concat(chunks.reverse());
    let text = combined.toString('utf8');
    // If we stopped mid-file, drop the potentially partial leading line.
    if (pos > 0) {
      const firstNl = text.indexOf('\n');
      text = firstNl === -1 ? '' : text.slice(firstNl + 1);
    }
    return parseLines(text).slice(-limit);
  } finally {
    fs.closeSync(fd);
  }
}

function readRange(fd, start, end) {
  if (end <= start) return Buffer.alloc(0);
  const buf = Buffer.allocUnsafe(end - start);
  const n = fs.readSync(fd, buf, 0, buf.length, start);
  return buf.subarray(0, n);
}

/**
 * Follows a contained JSONL file by byte offset, consuming only complete lines.
 * Tracks observed size, inode, prefix signature, and tail signature to catch
 * incomplete-suffix truncation, truncate-and-regrow, replacement, and removal.
 */
function createTail(rootDir, filePath) {
  let offset = 0;
  let observedSize = 0;
  let ino = null;
  let headSig = Buffer.alloc(0);
  let tailSig = Buffer.alloc(0);

  function resetState() {
    offset = 0;
    observedSize = 0;
    ino = null;
    headSig = Buffer.alloc(0);
    tailSig = Buffer.alloc(0);
  }

  function poll() {
    let fd;
    try {
      fd = openContainedFile(rootDir, filePath, fs.constants.O_RDONLY);
    } catch (err) {
      if (err.code === 'ENOENT') {
        const hadData = offset > 0 || observedSize > 0;
        resetState();
        return { reset: hadData, items: [] };
      }
      throw err;
    }
    try {
      const stat = fs.fstatSync(fd);
      let reset = false;
      if (ino !== null) {
        if (stat.ino !== ino || stat.size < offset || stat.size < observedSize) {
          reset = true;
        } else if (offset > 0) {
          const curHead = readRange(fd, 0, Math.min(offset, headSig.length));
          const curTail = readRange(fd, offset - tailSig.length, offset);
          if (!curHead.equals(headSig) || !curTail.equals(tailSig)) {
            reset = true;
          }
        }
      }
      if (reset) {
        offset = 0;
        headSig = Buffer.alloc(0);
        tailSig = Buffer.alloc(0);
      }
      ino = stat.ino;
      observedSize = stat.size;
      if (stat.size <= offset) return { reset, items: [] };

      const readEnd = Math.min(stat.size, offset + MAX_POLL_BYTES);
      const chunk = readRange(fd, offset, readEnd);
      const lastNewline = chunk.lastIndexOf(0x0a);
      if (lastNewline === -1) {
        // Guard against an unbounded single line without newline.
        if (chunk.length >= MAX_POLL_BYTES) {
          offset += chunk.length;
        }
        return { reset, items: [] };
      }
      const complete = chunk.subarray(0, lastNewline + 1);
      offset += complete.length;
      headSig = readRange(fd, 0, Math.min(offset, SIGNATURE_BYTES));
      tailSig = readRange(fd, Math.max(0, offset - SIGNATURE_BYTES), offset);
      return { reset, items: parseLines(complete.toString('utf8')) };
    } finally {
      fs.closeSync(fd);
    }
  }

  /** Advance tail directly to current end-of-file without parsing history. */
  function seekToEnd() {
    let fd;
    try {
      fd = openContainedFile(rootDir, filePath, fs.constants.O_RDONLY);
    } catch (err) {
      if (err.code === 'ENOENT') {
        resetState();
        return;
      }
      throw err;
    }
    try {
      const stat = fs.fstatSync(fd);
      ino = stat.ino;
      observedSize = stat.size;
      if (stat.size === 0) {
        offset = 0;
        headSig = Buffer.alloc(0);
        tailSig = Buffer.alloc(0);
        return;
      }
      // Find the last newline so partial tail lines are still picked up when completed.
      const scanStart = Math.max(0, stat.size - READ_CHUNK_BYTES);
      const tailBuf = readRange(fd, scanStart, stat.size);
      const lastNl = tailBuf.lastIndexOf(0x0a);
      offset = lastNl === -1 ? 0 : scanStart + lastNl + 1;
      headSig = readRange(fd, 0, Math.min(offset, SIGNATURE_BYTES));
      tailSig = readRange(fd, Math.max(0, offset - SIGNATURE_BYTES), offset);
    } finally {
      fs.closeSync(fd);
    }
  }

  return { poll, seekToEnd };
}

/** Stream full JSONL -> Markdown without applying the 500-message snapshot cap. */
async function streamMarkdownFromJsonl(rootDir, filePath, res, { contained = true } = {}) {
  let fd;
  try {
    fd = openForRead(rootDir, filePath, { contained });
  } catch {
    res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
    res.end('# 尚无对话记录\n');
    return;
  }
  const rs = fs.createReadStream(null, { fd, autoClose: true, encoding: 'utf8' });
  res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
  const rl = readline.createInterface({ input: rs, crlfDelay: Infinity });
  let wrote = false;
  try {
    for await (const line of rl) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        if (entry && typeof entry === 'object') {
          res.write(renderMarkdownEntry(entry));
          wrote = true;
        }
      } catch {}
    }
    if (!wrote) res.write('# 尚无对话记录\n');
    res.end();
  } catch {
    res.destroy();
  }
}

export function createMonitorServer({ runDir, port = DEFAULT_PORT, archivePath = null, uiPath = DEFAULT_UI } = {}) {
  if (!runDir) throw new Error('createMonitorServer requires runDir');
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid port (expected integer 0..65535): ${port}`);
  }
  const root = fs.realpathSync(path.resolve(runDir));
  const paths = getRunPaths(root);
  let archive = null;
  if (archivePath) {
    archive = fs.realpathSync(archivePath);
    if (!fs.statSync(archive).isFile()) throw new Error('archivePath must be a regular file');
  }

  const clients = new Map(); // response -> ping timer
  let tails = [];
  let lastStatus = '';
  let pollTimer = null;

  function drop(res) {
    clearInterval(clients.get(res));
    clients.delete(res);
  }

  function safeWriteSse(res, chunk) {
    if (res.destroyed || res.writableEnded || res.writableLength > MAX_CLIENT_BUFFER) {
      drop(res);
      res.destroy();
      return;
    }
    res.write(chunk);
  }

  function broadcast(event, payload) {
    const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of [...clients.keys()]) safeWriteSse(res, data);
  }

  function tick() {
    try {
      for (const { tail, event, file } of tails) {
        const { reset, items } = tail.poll();
        if (reset) broadcast('reset', { channel: 'live', file });
        for (const item of items) broadcast(event, item);
      }
      const status = readAllStatus(root);
      const serialized = JSON.stringify(status);
      if (serialized !== lastStatus) {
        lastStatus = serialized;
        broadcast('status', status);
      }
    } catch (err) {
      console.error(`monitor poll failed: ${err.code || err.message}`);
    }
  }

  function send(res, code, type, body) {
    res.writeHead(code, { 'Content-Type': `${type}; charset=utf-8` });
    res.end(body);
  }

  async function handle(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedHostHeader(req.headers.host)) return send(res, 403, 'text/plain', 'Forbidden');
    if (req.method !== 'GET') return send(res, 405, 'text/plain', 'Method not allowed');

    const url = new URL(req.url, `http://${HOST}`);
    const channel = url.searchParams.get('channel') === 'archive' ? 'archive' : 'live';

    if (url.pathname === '/' || url.pathname === '/index.html') {
      const html = fs.readFileSync(uiPath);
      res.setHeader('Content-Security-Policy', CSP);
      return send(res, 200, 'text/html', html);
    }
    if (url.pathname === '/api/snapshot') {
      const live = channel === 'live';
      const messages = live
        ? readLastJsonl(root, paths.chatJsonl, MAX_MESSAGES, { contained: true })
        : archive
          ? readLastJsonl(root, archive, MAX_MESSAGES, { contained: false })
          : [];
      return send(
        res,
        200,
        'application/json',
        JSON.stringify({
          channel,
          runId: path.basename(root),
          messages,
          stream: live ? readLastJsonl(root, paths.streamJsonl, MAX_STREAM, { contained: true }) : [],
          status: live ? readAllStatus(root) : {},
          hasArchive: archive !== null,
        }),
      );
    }
    if (url.pathname === '/api/live-chat.md') {
      if (channel === 'live') {
        let fd;
        try {
          fd = openContainedFile(root, paths.chatMd, fs.constants.O_RDONLY);
          res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
          const rs = fs.createReadStream(null, { fd, autoClose: true });
          rs.on('error', () => res.destroy());
          rs.pipe(res);
          return undefined;
        } catch (err) {
          if (fd !== undefined) fs.closeSync(fd);
          if (err.code !== 'ENOENT') {
            return send(res, 403, 'text/plain', 'Forbidden artifact path');
          }
        }
        await streamMarkdownFromJsonl(root, paths.chatJsonl, res, { contained: true });
        return undefined;
      }
      if (!archive) return send(res, 200, 'text/markdown', '# 尚无对话记录\n');
      await streamMarkdownFromJsonl(root, archive, res, { contained: false });
      return undefined;
    }
    if (url.pathname === '/api/events') {
      // Flush pending lines before subscribing so client reconciliation sees a consistent watermark.
      tick();
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      clients.set(
        res,
        setInterval(() => safeWriteSse(res, ': ping\n\n'), PING_MS),
      );
      res.on('close', () => drop(res));
      res.on('error', () => drop(res));
      return undefined;
    }
    return send(res, 404, 'text/plain', 'Not found');
  }

  const server = http.createServer((req, res) => {
    Promise.resolve(handle(req, res)).catch((err) => {
      console.error(`monitor request failed: ${err.code || err.message}`);
      if (res.headersSent) res.destroy();
      else send(res, 500, 'text/plain', 'Internal error');
    });
  });

  function stopTimers() {
    clearInterval(pollTimer);
    pollTimer = null;
    for (const res of [...clients.keys()]) {
      drop(res);
      res.end();
    }
  }
  server.on('close', stopTimers);

  function start() {
    tails = [
      { tail: createTail(root, paths.chatJsonl), event: 'message', file: 'chat' },
      { tail: createTail(root, paths.streamJsonl), event: 'stream', file: 'stream' },
    ];
    for (const { tail } of tails) tail.seekToEnd();
    lastStatus = JSON.stringify(readAllStatus(root));
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen({ host: HOST, port }, () => {
        server.removeListener('error', reject);
        pollTimer = setInterval(tick, POLL_MS);
        resolve(server.address());
      });
    });
  }

  function close() {
    stopTimers();
    return new Promise((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
      server.closeAllConnections();
      return undefined;
    });
  }

  return { server, start, close, getAddress: () => server.address() };
}

const USAGE = 'Usage: monitor-server.mjs [--run <dir-or-id>] [--port <n>] [--archive <jsonl>] [--ui <html>] [--host 127.0.0.1]';

function fail(message, code) {
  console.error(message);
  process.exit(code);
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const match = /^--(run|port|archive|ui|host)(?:=([\s\S]*))?$/.exec(argv[i]);
    if (!match) fail(USAGE, 2);
    const value = match[2] ?? argv[++i];
    if (value === undefined) fail(`Missing value for --${match[1]}\n${USAGE}`, 2);
    if (match[1] === 'host' && value !== HOST) fail(`Refusing to bind anything but ${HOST}`, 2);
    args[match[1]] = value;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const portText = args.port ?? process.env.PORT ?? String(DEFAULT_PORT);
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port > 65535) fail(`Invalid port\n${USAGE}`, 2);

  let monitor;
  try {
    monitor = createMonitorServer({
      runDir: resolveRunDir({ runArg: args.run }),
      port,
      archivePath: args.archive ?? null,
      uiPath: args.ui ? path.resolve(args.ui) : DEFAULT_UI,
    });
  } catch (err) {
    fail(err.message, 2);
  }

  try {
    const address = await monitor.start();
    console.log(`Cowork Live Monitor listening ONLY on http://${HOST}:${address.port}`);
  } catch (err) {
    fail(
      err.code === 'EADDRINUSE'
        ? `Port ${port} is already in use on ${HOST}; stop the other process or pass --port <n>`
        : `Failed to start monitor: ${err.message}`,
      1,
    );
  }

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => monitor.close().then(() => process.exit(0)));
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((err) => fail(err.message, 1));
}
