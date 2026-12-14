#!/usr/bin/env node
/**
 * Initialize a `.cowork-runs/<run-id>/` workspace cleanly without overwriting existing runs.
 * Pure Node 22+ ESM, zero external dependencies.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertNoSymlinkPath,
  assertWithinDir,
  atomicWriteFile,
  findRepoRoot,
  isMainModule,
  validateRunId,
} from './lib/paths.mjs';

function isExecutable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function expandTilde(candidate, home) {
  if (typeof candidate !== 'string') return '';
  if (candidate === '~') return home || candidate;
  if (candidate.startsWith('~/') || candidate.startsWith('~\\')) {
    return home ? path.join(home, candidate.slice(2)) : candidate;
  }
  return candidate;
}

export function detectAgentBinaries({ env = process.env, configPath } = {}) {
  let config = {};
  if (configPath) {
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Invalid JSON object in config: ${configPath}`);
    }
    config = parsed;
  }
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const defaultFallbacks = {
    claude: home ? [path.join(home, '.local', 'bin', 'claude')] : [],
    codex:
      process.platform === 'darwin'
        ? [path.join('/Applications', 'ChatGPT.app', 'Contents', 'Resources', 'codex-cli', 'bin', 'codex')]
        : [],
  };
  const pathDirs = env.PATH ? env.PATH.split(path.delimiter).filter(Boolean) : [];
  const result = {};

  for (const agent of ['claude', 'codex']) {
    const envKey = agent.toUpperCase() + '_BIN';
    const binCfg = config.binaries?.[agent];
    const legacyCfg = config[agent] ?? config[envKey];

    // Support both config.example.json (`binaries.<agent>.override`) and legacy (`<agent>` / `<agent>.path`)
    const configOverride =
      typeof binCfg?.override === 'string' && binCfg.override
        ? binCfg.override
        : typeof legacyCfg === 'string'
          ? legacyCfg
          : typeof legacyCfg?.path === 'string'
            ? legacyCfg.path
            : '';

    const configEnvKey = typeof binCfg?.env === 'string' && binCfg.env ? binCfg.env : envKey;
    const configFallbacks = Array.isArray(binCfg?.fallbacks) ? binCfg.fallbacks : [];

    const candidates = [
      [configOverride, 'config'],
      [env[configEnvKey], 'env'],
      ...pathDirs.flatMap((dir) =>
        (process.platform === 'win32'
          ? [agent + '.exe', agent + '.cmd', agent + '.bat', agent]
          : [agent]
        ).map((name) => [path.resolve(dir, name), 'path']),
      ),
      ...configFallbacks.map((p) => [p, 'fallback']),
      ...defaultFallbacks[agent].map((p) => [p, 'fallback']),
    ];

    result[agent] = { found: false, path: null, source: null };
    for (const [rawCandidate, source] of candidates) {
      if (typeof rawCandidate !== 'string' || !rawCandidate.trim()) continue;
      const expanded = expandTilde(rawCandidate.trim(), home);
      const baseDir = source === 'config' && configPath ? path.dirname(path.resolve(configPath)) : '.';
      const file = path.resolve(baseDir, expanded);
      if (isExecutable(file)) {
        result[agent] = { found: true, path: file, source };
        break;
      }
    }
  }
  return result;
}

function gitMetadata(repoRoot) {
  const options = { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };
  const head = spawnSync('git', ['rev-parse', 'HEAD'], options);
  if (head.error) {
    if (head.error.code === 'ENOENT') {
      return { baseSha: 'non-git', gitignoreOk: false, trackedUnderCoworkRuns: [] };
    }
    throw head.error;
  }
  const ignored = spawnSync('git', ['check-ignore', '-q', '.cowork-runs/'], options);
  const tracked = spawnSync('git', ['ls-files', '-z', '--', '.cowork-runs'], options);
  if (ignored.error || tracked.error) {
    throw ignored.error ?? tracked.error;
  }
  if (head.status === 0 && (![0, 1].includes(ignored.status) || tracked.status !== 0)) {
    throw new Error('Could not inspect .cowork-runs with git');
  }
  return {
    baseSha: head.status === 0 ? head.stdout.trim() : 'non-git',
    gitignoreOk: ignored.status === 0,
    trackedUnderCoworkRuns: tracked.status === 0 ? tracked.stdout.split('\0').filter(Boolean) : [],
  };
}

export function initRun({ runId, repoRoot = findRepoRoot(), configPath, setCurrent = true } = {}) {
  validateRunId(runId);
  const absRepo = path.resolve(repoRoot);
  let repoIsDir = false;
  try {
    repoIsDir = fs.statSync(absRepo).isDirectory();
  } catch {}
  if (!repoIsDir) {
    throw new Error(`Repository directory does not exist: ${absRepo}`);
  }

  const runsDir = path.join(absRepo, '.cowork-runs');
  const runDir = path.join(runsDir, runId);
  const current = path.join(runsDir, 'current');
  assertNoSymlinkPath(absRepo, runsDir);
  assertWithinDir(absRepo, runsDir);
  assertWithinDir(runsDir, runDir);
  if (setCurrent) assertWithinDir(runsDir, current);

  // Validate git & config BEFORE mutating the filesystem.
  const { baseSha, gitignoreOk, trackedUnderCoworkRuns } = gitMetadata(absRepo);
  const agents = detectAgentBinaries({ configPath });

  fs.mkdirSync(runsDir, { recursive: true });
  try {
    fs.mkdirSync(runDir);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('Run already exists');
    throw error;
  }

  try {
    for (const dir of ['copies', 'agents', 'review', 'evidence', 'status']) {
      fs.mkdirSync(path.join(runDir, dir));
    }
    const metadata = '\nRun ID: ' + runId + '\nBase SHA: ' + baseSha + '\nDate: ' + new Date().toISOString() + '\n';
    const templates = {
      'brief.md': '# Run brief\n' + metadata + '\n## Objective\n\n## Scope\n',
      'contracts.md': '# Run contracts\n' + metadata + '\n## Interfaces\n\n## Acceptance criteria\n',
      'handoff.md': '# Run handoff\n' + metadata + '\n## Changes\n\n## Verification\n\n## Deviations\n\n## Untested paths\n',
    };
    for (const [file, content] of Object.entries(templates)) {
      atomicWriteFile(path.join(runDir, file), content);
    }
    if (setCurrent) atomicWriteFile(current, runId + '\n');
  } catch (err) {
    // Clean up partial scaffold so retries don't fail with "Run already exists".
    try {
      fs.rmSync(runDir, { recursive: true, force: true });
    } catch {}
    throw err;
  }

  return { ok: true, runId, runDir, baseSha, gitignoreOk, trackedUnderCoworkRuns, agents };
}

function parseArgs(args) {
  const options = {};
  if (!args.length || args[0].startsWith('--')) throw new Error('Missing run ID');
  options.runId = args.shift();
  while (args.length) {
    const arg = args.shift();
    if (arg === '--no-set-current') {
      options.setCurrent = false;
    } else if (arg === '--repo' || arg === '--config') {
      if (!args[0] || args[0].startsWith('--')) throw new Error('Missing value');
      options[arg === '--repo' ? 'repoRoot' : 'configPath'] = args.shift();
    } else {
      throw new Error('Unknown option');
    }
  }
  return options;
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch {
    console.error('Usage: node scripts/cowork-init.mjs <run-id> [--repo <dir>] [--config <path>] [--no-set-current]');
    return 2;
  }
  try {
    console.log(JSON.stringify(initRun(options)));
    return 0;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (isMainModule(import.meta.url)) process.exitCode = main();
