#!/usr/bin/env node
/**
 * Fail-closed privacy & secret redline scanner for tri-agent-cowork.
 * Never echoes matched secrets. Pure Node 22+ ESM, zero external dependencies.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isMainModule } from './lib/paths.mjs';

const safeHomeSegments = new Set(['<user>', '<name>', '<you>', 'example', 'placeholder']);
const safeEmailDomains = new Set(['example.com', 'example.org', 'example.net', 'localhost']);
const assetExtensions = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'avif', 'bmp', 'mp4', 'mov', 'pdf', 'css', 'js', 'mjs', 'ts', 'json']);

function cleanHomeSegment(raw) {
  return raw.replace(/[`.,;:!?]+$/, '').toLowerCase();
}

const rules = [
  [
    'home-path',
    /(?:\/(?:Users|home)\/|[a-z]:\\Users\\)(<[^<>/\\\s]+>|[^\s/\\'"`<>:;,()[\]{}]+)/gi,
    ([, segment]) => {
      const cleaned = cleanHomeSegment(segment);
      return cleaned.length > 0 && !safeHomeSegments.has(cleaned);
    },
  ],
  [
    'private-ipv4',
    /(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.])/g,
    ([, ...octets]) => {
      const nums = octets.map(Number);
      const [a, b] = nums;
      return (
        nums.every((n) => n >= 0 && n <= 255) &&
        (a === 10 ||
          (a === 172 && b >= 16 && b <= 31) ||
          (a === 192 && b === 168) ||
          (a === 100 && b >= 64 && b <= 127))
      );
    },
  ],
  ['tailscale-ipv6', new RegExp('fd7a:115c:' + 'a1e0:', 'gi')],
  [
    'email',
    /(?<![\w.%+-])[a-z0-9.!#$%&'*+/=?^_{}|~-]+@([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)\b/gi,
    ([, domain]) => {
      const lower = domain.toLowerCase();
      if (!lower.includes('.') || safeEmailDomains.has(lower)) return false;
      const tld = lower.slice(lower.lastIndexOf('.') + 1);
      if (!/^[a-z]{2,}$/.test(tld)) return false;
      if (assetExtensions.has(tld)) return false;
      return true;
    },
  ],
  ['private-key', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g],
  [
    'secret-token',
    /(?<![a-zA-Z0-9_-])(?:sk-[a-zA-Z0-9_-]{16,}|ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|AIza[0-9a-zA-Z_-]{20,}|[Bb][Ee][Aa][Rr][Ee][Rr]\s+[a-zA-Z0-9._-]{20,})/g,
  ],
];

function normalizeLine(rawLine) {
  return rawLine
    .replace(/\\u002[fF]/g, '/')
    .replace(/\\u005[cC]/g, '\\')
    .replace(/\\+\//g, '/')
    .replace(/\\{2,}/g, '\\')
    .replace(/\\[ntr]/g, ' ');
}

/** Decode buffer strictly: handles UTF-8 and UTF-16 BOM; rejects NUL-containing binary data. */
export function decodeStrictText(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const body = Buffer.from(buf.subarray(2));
    if (body.length % 2 !== 0) throw new Error('truncated UTF-16BE content');
    body.swap16();
    return body.toString('utf16le');
  }
  if (buf.includes(0x00)) {
    throw new Error('binary or NUL-containing content cannot be scanned as text');
  }
  return buf.toString('utf8');
}

export function scanText(text, sourceLabel) {
  const findings = [];
  for (const [index, rawLine] of String(text).split(/\r\n?|\n/).entries()) {
    const line = normalizeLine(rawLine);
    for (const [rule, pattern, accepts = () => true] of rules) {
      for (const match of line.matchAll(pattern)) {
        if (accepts(match)) findings.push({ file: sourceLabel, line: index + 1, rule });
      }
    }
  }
  return findings;
}

/** Redact privacy-sensitive tokens/paths/IPs/emails in a string for safe log/stream persistence. */
export function redactText(text) {
  let out = normalizeLine(String(text ?? ''));
  for (const [rule, pattern, accepts = () => true] of rules) {
    out = out.replace(pattern, (...args) => {
      const match = args.slice(0, -2);
      return accepts(match) ? `[REDACTED:${rule}]` : args[0];
    });
  }
  return out;
}

export function scanFiles(filePaths, { cwd = process.cwd() } = {}) {
  const findings = [];
  const errors = [];

  function visit(file, label, ancestors) {
    try {
      const stat = fs.statSync(file);
      if (stat.isFile()) {
        const text = decodeStrictText(fs.readFileSync(file));
        for (const finding of scanText(text, label)) findings.push(finding);
      } else if (stat.isDirectory()) {
        const real = fs.realpathSync(file);
        if (ancestors.has(real)) {
          errors.push({ file: label, error: 'directory cycle' });
          return;
        }
        const descendants = new Set([...ancestors, real]);
        for (const name of fs.readdirSync(file).sort()) {
          visit(path.join(file, name), path.join(label, name), descendants);
        }
      } else {
        errors.push({ file: label, error: 'not a regular file or directory' });
      }
    } catch (error) {
      errors.push({ file: label, error: error.code ?? error.message ?? 'file scan failed' });
    }
  }

  for (const file of filePaths) visit(path.resolve(cwd, file), file, new Set());
  return { findings, errors };
}

function gitBuffer(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function scanStaged({ cwd = process.cwd() } = {}) {
  const findings = [];
  const errors = [];
  let rawEntries;
  try {
    const out = gitBuffer(cwd, ['diff', '--cached', '--raw', '--no-relative', '--diff-filter=d', '-z', '--']).toString('utf8');
    const tokens = out.split('\0');
    rawEntries = [];
    for (let i = 0; i < tokens.length; i++) {
      const header = tokens[i];
      if (!header || !header.startsWith(':')) continue;
      // Format: :<oldmode> <newmode> <oldsha> <newsha> <status>\0<path>[\0<newpath>]
      const parts = header.slice(1).split(' ');
      const newMode = parts[1] || '';
      const status = parts[4] || '';
      const firstPath = tokens[++i];
      const filePath = (status.startsWith('R') || status.startsWith('C')) ? tokens[++i] : firstPath;
      if (filePath) rawEntries.push({ mode: newMode, file: filePath });
    }
  } catch {
    return { findings, errors: [{ file: '<index>', error: 'git failed to list staged files' }] };
  }

  for (const { mode, file } of rawEntries) {
    // Always scan staged filename itself (catches email/home-path in filenames).
    for (const f of scanText(file, file)) {
      findings.push({ file, line: 0, rule: f.rule });
    }
    // Skip gitlink submodules (160000) — they have no blob in the superproject index.
    if (mode === '160000') continue;
    try {
      const buf = gitBuffer(cwd, ['cat-file', 'blob', ':' + file]);
      const text = decodeStrictText(buf);
      for (const finding of scanText(text, file)) findings.push(finding);
    } catch (error) {
      errors.push({ file, error: error.message?.includes('binary') ? error.message : 'git failed to read staged file' });
    }
  }
  return { findings, errors };
}

function parseArgs(args) {
  const options = { paths: [], cwd: process.cwd() };
  while (args.length) {
    const arg = args.shift();
    if (arg === '--') {
      options.paths.push(...args);
      break;
    }
    if (arg === '--cwd') {
      if (!args[0] || args[0].startsWith('--')) throw new Error('Missing cwd');
      options.cwd = path.resolve(args.shift());
    } else if (['--staged', '--stdin', '--json'].includes(arg)) {
      options[arg.slice(2)] = true;
    } else if (arg.startsWith('-')) {
      throw new Error('Unknown option');
    } else {
      options.paths.push(arg);
    }
  }
  if (!options.staged && !options.stdin && !options.paths.length) throw new Error('Missing input');
  return options;
}

function printableFile(file, cwd) {
  let label = file;
  if (path.isAbsolute(label)) {
    const rel = path.relative(cwd, label);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) label = rel;
  }
  if (scanText(label, '').length) {
    label = redactText(label);
  }
  return label.replace(/[\x00-\x1f\x7f]/g, '?');
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch {
    console.error('Usage: node scripts/privacy-scan.mjs [--staged] [--stdin] [--json] [--cwd <dir>] [paths...]');
    return 2;
  }

  const { findings, errors } = scanFiles(options.paths, options);
  if (options.staged) {
    const staged = scanStaged(options);
    for (const finding of staged.findings) findings.push(finding);
    for (const error of staged.errors) errors.push(error);
  }
  if (options.stdin) {
    try {
      const text = decodeStrictText(fs.readFileSync(0));
      for (const finding of scanText(text, '<stdin>')) findings.push(finding);
    } catch (error) {
      errors.push({ file: '<stdin>', error: error.message || 'could not read stdin' });
    }
  }

  for (const report of [...findings, ...errors]) report.file = printableFile(report.file, options.cwd);
  if (options.json) {
    console.log(JSON.stringify({ findings, errors }));
  } else {
    for (const { file, line, rule } of findings) console.log('%s:%d: %s', file, line, rule);
    for (const { file, error } of errors) console.error('%s: %s', file, error);
  }
  return errors.length ? 2 : Number(findings.length > 0);
}

if (isMainModule(import.meta.url)) process.exitCode = main();
