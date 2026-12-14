/**
 * Shared path, containment, validation, locking, and atomic-write helpers
 * for tri-agent-cowork. Pure Node 22+ ESM, zero external dependencies.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const AGENT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const MAX_LINK_DEPTH = 40;
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

export function isMainModule(importMetaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    return fs.realpathSync(fileURLToPath(importMetaUrl)) === fs.realpathSync(argv1);
  } catch {
    return false;
  }
}

export function validateRunId(runId) {
  if (
    typeof runId !== 'string' ||
    !RUN_ID_RE.test(runId) ||
    runId.includes('..') ||
    runId.toLowerCase() === 'current'
  ) {
    throw new Error(`Invalid or reserved run ID: ${JSON.stringify(runId)}`);
  }
  return runId;
}

export function validateAgentId(agentId) {
  if (typeof agentId !== 'string' || !AGENT_ID_RE.test(agentId)) {
    throw new Error(`Invalid agent ID: ${JSON.stringify(agentId)}`);
  }
  return agentId;
}

export function findRepoRoot(startDir = process.cwd()) {
  const start = path.resolve(startDir);
  let dir = start;
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
}

/** Realpath of `target`, tolerating a missing tail. Dangling symlinks are followed, not trusted. */
function realResolve(target, depth = 0) {
  if (depth > MAX_LINK_DEPTH) throw new Error('Too many levels of symbolic links');
  try {
    return fs.realpathSync(target);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const parent = path.dirname(target);
  if (parent === target) return target;
  let link = null;
  try {
    if (fs.lstatSync(target).isSymbolicLink()) link = fs.readlinkSync(target);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (link !== null) return realResolve(path.resolve(realResolve(parent, depth + 1), link), depth + 1);
  return path.join(realResolve(parent, depth + 1), path.basename(target));
}

/** A relative `candidatePath` is taken relative to `parentDir`. Returns the resolved real path. */
export function assertWithinDir(parentDir, candidatePath) {
  const parent = realResolve(path.resolve(parentDir));
  const candidate = realResolve(path.resolve(parentDir, candidatePath));
  const rel = path.relative(parent, candidate);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Path escapes its parent directory: ${candidatePath}`);
  }
  return candidate;
}

/** Ensure no path segment from `rootDir` down to `targetPath` is a symlink, and `targetPath` stays inside `rootDir`. */
export function assertNoSymlinkPath(rootDir, targetPath) {
  const canonicalRoot = realResolve(path.resolve(rootDir));
  const absTarget = path.resolve(rootDir, targetPath);
  const resolved = assertWithinDir(canonicalRoot, absTarget);
  const rel = path.relative(canonicalRoot, resolved);
  if (rel) {
    let cur = canonicalRoot;
    for (const part of rel.split(path.sep)) {
      cur = path.join(cur, part);
      try {
        if (fs.lstatSync(cur).isSymbolicLink()) {
          throw new Error(`Symlink not permitted inside run directory: ${part}`);
        }
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
        break;
      }
    }
  }
  // Also check lexical leaf if target differs lexically from canonical path.
  try {
    if (fs.lstatSync(absTarget).isSymbolicLink()) {
      throw new Error(`Symlink leaf not permitted: ${path.basename(absTarget)}`);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return resolved;
}

export function assertContainedDir(rootDir, dirPath) {
  const resolved = assertNoSymlinkPath(rootDir, dirPath);
  try {
    const st = fs.lstatSync(resolved);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new Error(`Expected regular directory inside root: ${path.basename(resolved)}`);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return resolved;
}

/**
 * Safely open a regular file strictly contained inside `rootDir`, rejecting symlinks
 * via both path checks and `O_NOFOLLOW`, plus verifying `fstatSync(fd).isFile()`.
 */
export function openContainedFile(rootDir, targetPath, flags, mode = 0o644) {
  const resolved = assertNoSymlinkPath(rootDir, targetPath);
  const fd = fs.openSync(resolved, flags | NOFOLLOW, mode);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) {
      throw new Error(`Refusing non-regular file: ${path.basename(resolved)}`);
    }
    return fd;
  } catch (err) {
    fs.closeSync(fd);
    throw err;
  }
}

export function atomicWriteFile(filePath, content, options = {}) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  try {
    if (fs.lstatSync(filePath).isSymbolicLink()) {
      throw new Error(`Refusing to replace symlink: ${path.basename(filePath)}`);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const tmp = path.join(dir, `${path.basename(filePath)}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`);
  try {
    fs.writeFileSync(tmp, content, { flag: 'wx', mode: options.mode ?? 0o644 });
    if (options.mode !== undefined) fs.chmodSync(tmp, options.mode); // not subject to umask
    fs.renameSync(tmp, filePath);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

function sleepMs(ms) {
  Atomics.wait(SLEEP_BUF, 0, 0, ms);
}

/** Cross-process advisory lock using atomic directory creation with stale lock recovery. */
export function withFileLock(lockDir, fn, { timeoutMs = 4000, staleMs = 10_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let acquired = false;
  while (!acquired) {
    try {
      fs.mkdirSync(lockDir);
      acquired = true;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try {
        const st = fs.lstatSync(lockDir);
        if (st.isDirectory() && Date.now() - st.mtimeMs > staleMs) {
          fs.rmSync(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch {}
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for lock: ${path.basename(lockDir)}`);
      }
      sleepMs(8);
    }
  }
  try {
    return fn();
  } finally {
    try {
      fs.rmSync(lockDir, { recursive: true, force: true });
    } catch {}
  }
}

function validatedRunsDir(repoRoot) {
  const runsDir = path.join(repoRoot, '.cowork-runs');
  assertNoSymlinkPath(repoRoot, runsDir);
  return assertWithinDir(repoRoot, runsDir);
}

function fromCurrentPointer(repoRoot) {
  const runsDir = validatedRunsDir(repoRoot);
  const pointerPath = path.join(runsDir, 'current');
  let raw;
  let fd;
  try {
    fd = openContainedFile(runsDir, pointerPath, fs.constants.O_RDONLY);
    raw = fs.readFileSync(fd, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error('No run specified: pass --run, set COWORK_RUN_DIR, or create .cowork-runs/current');
    }
    throw err;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  const value = raw.split('\n')[0].trim();
  if (!value) throw new Error('.cowork-runs/current is empty');
  if (/[/\\]/.test(value)) {
    if (path.isAbsolute(value) || path.win32.isAbsolute(value) || value.split(/[/\\]/).includes('..')) {
      throw new Error('.cowork-runs/current must be a run ID or a relative subpath inside .cowork-runs/');
    }
  } else {
    validateRunId(value);
  }
  const dir = path.join(runsDir, value);
  const resolved = assertNoSymlinkPath(runsDir, dir);
  if (resolved === assertWithinDir(runsDir, runsDir)) {
    throw new Error('.cowork-runs/current does not name a run');
  }
  return resolved;
}

export function resolveRunDir({ runArg, env = process.env, cwd = process.cwd(), mustExist = true } = {}) {
  let dir;
  if (runArg !== undefined && runArg !== null) {
    if (/[/\\]/.test(runArg) || runArg.startsWith('.') || path.isAbsolute(runArg)) {
      dir = path.resolve(cwd, runArg);
    } else {
      const repoRoot = findRepoRoot(cwd);
      const runsDir = validatedRunsDir(repoRoot);
      dir = assertNoSymlinkPath(runsDir, path.join(runsDir, validateRunId(runArg)));
    }
  } else if (env.COWORK_RUN_DIR) {
    dir = path.resolve(cwd, env.COWORK_RUN_DIR);
  } else {
    dir = fromCurrentPointer(findRepoRoot(cwd));
  }

  if (mustExist) {
    let isDir = false;
    try {
      isDir = fs.statSync(dir).isDirectory();
    } catch {}
    if (!isDir) throw new Error(`Run directory does not exist (stale pointer?): ${dir}`);
    return fs.realpathSync(dir);
  }
  return dir;
}

export function getRunPaths(runDir) {
  return {
    root: runDir,
    chatJsonl: path.join(runDir, 'live-chat.jsonl'),
    chatMd: path.join(runDir, 'live-chat.md'),
    streamJsonl: path.join(runDir, 'live-stream.jsonl'),
    streamLog: path.join(runDir, 'live-stream.log'),
    statusDir: path.join(runDir, 'status'),
    legacyStatusJson: path.join(runDir, 'agent-status.json'),
    eventsJsonl: path.join(runDir, 'events.jsonl'),
  };
}
