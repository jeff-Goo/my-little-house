#!/usr/bin/env node
/**
 * Zero-dependency DeepSeek API runner for tri-agent-cowork.
 * Acts as a text-only peer (design alignment, isolated @@FILE builds, read-only blind review)
 * when Codex CLI is quota-capped or unavailable.
 *
 * Security:
 * - Reads DEEPSEEK_API_KEY from process.env or ~/.config/cowork/secrets.env (outside repo).
 * - Runs privacy-scan.mjs on every outgoing prompt before calling the API.
 * - Never prints, logs, or writes API keys.
 * - Optional --extract-dir jails @@FILE outputs strictly inside the target isolated copy.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PRIVACY_SCAN = path.join(SCRIPT_DIR, 'privacy-scan.mjs');

function parseArgs(argv) {
  const opts = {
    model: 'deepseek-chat',
    baseUrl: process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com',
    promptFile: null,
    systemFile: null,
    system: 'You are a senior software engineer collaborating in a disciplined multi-agent workflow. Be concise, concrete, and strictly respect all contracts and boundaries.',
    outFile: null,
    extractDir: null,
    maxTokens: null,
    temperature: 0.2,
    timeoutMs: 240000,
    skipPrivacy: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => { if (i + 1 >= argv.length) throw new Error(`Missing value for ${a}`); return argv[++i]; };
    if (a === '--model' || a === '-m') opts.model = next();
    else if (a === '--base-url') opts.baseUrl = next();
    else if (a === '--prompt' || a === '-p') opts.promptFile = next();
    else if (a === '--system') opts.system = next();
    else if (a === '--system-file') opts.systemFile = next();
    else if (a === '--out' || a === '-o') opts.outFile = next();
    else if (a === '--extract-dir') opts.extractDir = next();
    else if (a === '--max-tokens') opts.maxTokens = Number(next());
    else if (a === '--temperature') opts.temperature = Number(next());
    else if (a === '--timeout-ms') opts.timeoutMs = Number(next());
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node deepseek-exec.mjs --prompt <file> [--model deepseek-chat|deepseek-reasoner] [--out <file>] [--extract-dir <dir>]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return opts;
}

function loadSecretKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY.trim();
  const secretsPath = path.join(os.homedir(), '.config', 'cowork', 'secrets.env');
  if (!fs.existsSync(secretsPath)) return '';
  const text = fs.readFileSync(secretsPath, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?DEEPSEEK_API_KEY\s*=\s*["']?([^"'\s#]+)["']?/);
    if (m) return m[1].trim();
  }
  return '';
}

function runPrivacyGate(filePath) {
  if (!fs.existsSync(PRIVACY_SCAN)) return;
  try {
    execFileSync(process.execPath, [PRIVACY_SCAN, filePath], { stdio: 'pipe' });
  } catch (err) {
    const out = (err.stdout?.toString() || '') + (err.stderr?.toString() || '');
    throw new Error(`Privacy scan blocked dispatch for ${filePath}:\n${out.trim()}`);
  }
}

function extractFiles(replyText, targetDir) {
  const root = path.resolve(targetDir);
  fs.mkdirSync(root, { recursive: true });
  const written = [];
  const regex = /^@@FILE\s+([^\r\n]+)\r?\n([\s\S]*?)(?=^@@FILE\s+|^@@END\b|\Z)/gm;
  // Use manual line scanner for exact EOF handling
  const lines = replyText.split(/\r?\n/);
  let curPath = null;
  let buf = [];
  const flush = () => {
    if (!curPath) return;
    const rel = curPath.trim();
    if (!rel || path.isAbsolute(rel) || rel.includes('\0') || rel.split(/[\\/]/).includes('..')) {
      throw new Error(`Unsafe @@FILE path rejected: ${rel}`);
    }
    const full = path.resolve(root, rel);
    if (!full.startsWith(root + path.sep)) throw new Error(`Path escape rejected: ${rel}`);
    const content = buf.join('\n').replace(/^```[a-zA-Z0-9_-]*\n/, '').replace(/\n```\s*$/, '') + '\n';
    if (content.includes('\0')) throw new Error(`NUL byte rejected in ${rel}`);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
    written.push(rel);
    curPath = null;
    buf = [];
  };
  for (const line of lines) {
    const m = line.match(/^@@FILE\s+(.+)$/);
    if (m) { flush(); curPath = m[1]; continue; }
    if (line.trim() === '@@END') { flush(); continue; }
    if (curPath) buf.push(line);
  }
  flush();
  return written;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const apiKey = loadSecretKey();
  if (!apiKey) {
    console.error('ERROR: DEEPSEEK_API_KEY not found in environment or ~/.config/cowork/secrets.env');
    process.exit(2);
  }

  let promptText = '';
  let tempPrompt = null;
  if (opts.promptFile) {
    runPrivacyGate(opts.promptFile);
    promptText = fs.readFileSync(opts.promptFile, 'utf8');
  } else {
    promptText = fs.readFileSync(0, 'utf8');
    tempPrompt = path.join(os.tmpdir(), `deepseek-prompt-${Date.now()}.txt`);
    fs.writeFileSync(tempPrompt, promptText, 'utf8');
    try { runPrivacyGate(tempPrompt); } finally { try { fs.unlinkSync(tempPrompt); } catch {} }
  }

  const systemText = opts.systemFile ? fs.readFileSync(opts.systemFile, 'utf8') : opts.system;
  const endpoint = opts.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const resolvedMaxTokens = Number.isFinite(opts.maxTokens) && opts.maxTokens > 0
    ? opts.maxTokens
    : (opts.model.includes('reasoner') ? 16384 : 8192);
  const payload = {
    model: opts.model,
    messages: [
      { role: 'system', content: systemText },
      { role: 'user', content: promptText },
    ],
    max_tokens: resolvedMaxTokens,
  };
  // deepseek-reasoner ignores/rejects temperature in some revisions
  if (!opts.model.includes('reasoner') && Number.isFinite(opts.temperature)) {
    payload.temperature = opts.temperature;
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  const rawText = await res.text();
  if (!res.ok) {
    console.error(`DeepSeek API HTTP ${res.status}: ${rawText.slice(0, 400)}`);
    process.exit(1);
  }
  const data = JSON.parse(rawText);
  const choice = data.choices?.[0] || {};
  const msg = choice.message || {};
  const content = msg.content || '';
  if (!content.trim()) {
    console.error(`DeepSeek API returned empty content (finish_reason=${choice.finish_reason}, usage=${JSON.stringify(data.usage || null)}).`);
    process.exit(1);
  }

  if (opts.outFile) {
    fs.mkdirSync(path.dirname(path.resolve(opts.outFile)), { recursive: true });
    fs.writeFileSync(opts.outFile, content, 'utf8');
  }
  let extracted = [];
  if (opts.extractDir) {
    extracted = extractFiles(content, opts.extractDir);
  }

  const meta = {
    ok: true,
    model: data.model || opts.model,
    usage: data.usage || null,
    outFile: opts.outFile,
    extracted,
  };
  if (opts.outFile) {
    console.log(JSON.stringify(meta));
  } else {
    process.stdout.write(content + (content.endsWith('\n') ? '' : '\n'));
  }
}

main().catch(err => {
  console.error(err.message || String(err));
  process.exit(1);
});
