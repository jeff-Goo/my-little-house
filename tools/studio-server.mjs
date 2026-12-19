#!/usr/bin/env node
/**
 * Notebook J · Local Desktop Studio Backend (Loopback-only, zero external dependencies).
 * Powers Notebook J.app (WKWebView) and exposes a token-guarded local API for editing
 * content/, uploading images & PDFs, running build + privacy checks, and syncing to VPS.
 */
import { execFile, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { scanText } from '../.agents/skills/tri-agent-cowork/scripts/privacy-scan.mjs';
import { createRelayServer } from '../server/relay.mjs';
import { buildSite, listImages, listPdfs, parseFrontmatter, renderMarkdown } from './build-site.mjs';
import { CATEGORIES, createNote, makeSlug, noteSource } from './new-note.mjs';

const execFileAsync = promisify(execFile);
const DEFAULT_REPO = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_UI_DIR = fileURLToPath(new URL('../desktop/notebook-studio/ui', import.meta.url));

const UI_MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.avif', 'image/avif'],
  ['.pdf', 'application/pdf'],
  ['.woff2', 'font/woff2'],
]);

const BIN_SCAN_SKIP = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico',
  '.woff', '.woff2', '.ttf', '.mp3', '.ogg', '.wav', '.mp4', '.webm', '.dmg', '.zip',
]);

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function todayStr() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function shellQuote(arg) {
  const s = String(arg ?? '');
  if (/^[A-Za-z0-9_./:@=-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function toTildePath(fullPath) {
  const home = os.homedir();
  return fullPath.startsWith(home) ? '~' + fullPath.slice(home.length) : fullPath;
}

function studioConfigPath() {
  return path.join(os.homedir(), '.config', 'notebook-j', 'studio.json');
}

function readStudioConfig(repoDir) {
  const cfgFile = studioConfigPath();
  if (fs.existsSync(cfgFile)) {
    try { return JSON.parse(fs.readFileSync(cfgFile, 'utf8')); }
    catch { /* ignore corrupt local config */ }
  }
  // Auto-seed vpsHost from git-ignored local ops runbook if present
  const runbook = path.join(repoDir, '.cowork-runs', 'server-ops-runbook.md');
  if (fs.existsSync(runbook)) {
    try {
      const txt = fs.readFileSync(runbook, 'utf8');
      const m = /ssh\s+([A-Za-z0-9._-]+(?:\x40)[A-Za-z0-9._-]+)/.exec(txt);
      if (m) {
        const seeded = { vpsHost: m[1] };
        saveStudioConfig(seeded);
        return seeded;
      }
    } catch { /* ignore */ }
  }
  return { vpsHost: '' };
}

function saveStudioConfig(cfg) {
  const cfgFile = studioConfigPath();
  fs.mkdirSync(path.dirname(cfgFile), { recursive: true, mode: 0o700 });
  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
}

function sanitizeBaseName(raw, fallbackExt = '') {
  const base = path.basename(String(raw || '').trim());
  const ext = (path.extname(base) || fallbackExt).toLowerCase();
  const stem = base.slice(0, base.length - path.extname(base).length)
    .normalize('NFKD')
    .replace(/[^\w\u4e00-\u9fa5.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72) || 'item';
  return `${stem}${ext}`;
}

function toBool(v) {
  return v === true || v === 'true';
}

function toTags(v) {
  if (Array.isArray(v)) return v.map(x => String(x).trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(/[,，]/).map(x => x.trim()).filter(Boolean);
  return [];
}

function serializeFrontmatter(meta) {
  const lines = [
    '---',
    `title: ${JSON.stringify(String(meta.title || '').trim())}`,
    `slug: ${String(meta.slug || '').trim()}`,
    `date: ${String(meta.date || todayStr()).trim()}`,
  ];
  if (meta.updated) lines.push(`updated: ${String(meta.updated).trim()}`);
  lines.push(`category: ${String(meta.category || 'life').trim()}`);
  const tags = toTags(meta.tags);
  lines.push(`tags: [${tags.map(t => JSON.stringify(t)).join(', ')}]`);
  lines.push(`summary: ${JSON.stringify(String(meta.summary || '').trim())}`);
  lines.push(`pinned: ${toBool(meta.pinned) ? 'true' : 'false'}`);
  if (meta.pdf) lines.push(`pdf: ${path.basename(String(meta.pdf).trim())}`);
  lines.push(`draft: ${toBool(meta.draft) ? 'true' : 'false'}`);
  lines.push('---');
  return lines.join('\n');
}

function readNoteEntry(boxDir, box, file) {
  const full = path.join(boxDir, file);
  const raw = fs.readFileSync(full, 'utf8');
  const { data, body } = parseFrontmatter(raw);
  const fm = /^(\d{4}-\d{2}-\d{2})-(.+)\.md$/.exec(file);
  return {
    file,
    box,
    title: String(data.title || (fm ? fm[2] : file.replace(/\.md$/, ''))).trim(),
    slug: String(data.slug || (fm ? fm[2] : file.replace(/\.md$/, ''))).trim(),
    date: String(data.date || (fm ? fm[1] : todayStr())).trim(),
    updated: data.updated ? String(data.updated).trim() : '',
    category: String(data.category || 'life').trim(),
    tags: toTags(data.tags),
    summary: typeof data.summary === 'string' ? data.summary.trim() : '',
    pinned: toBool(data.pinned),
    draft: toBool(data.draft),
    pdf: data.pdf ? path.basename(String(data.pdf).trim()) : '',
    body,
  };
}

function listAllNotes(contentDir) {
  const out = [];
  for (const box of ['notes', 'private']) {
    const dir = path.join(contentDir, box);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).sort()) {
      if (!file.endsWith('.md') || file.startsWith('.')) continue;
      const full = path.join(dir, file);
      if (!fs.statSync(full).isFile()) continue;
      try {
        const entry = readNoteEntry(dir, box, file);
        const { body: _omit, ...meta } = entry;
        out.push(meta);
      } catch { /* skip malformed manual scratch file */ }
    }
  }
  out.sort((a, b) => (b.updated || b.date).localeCompare(a.updated || a.date) || a.file.localeCompare(b.file));
  return out;
}

export function runPrivacyCheck(repoDir) {
  const findings = [];
  function walk(rel) {
    const full = path.join(repoDir, rel);
    if (!fs.existsSync(full)) return;
    const st = fs.statSync(full);
    if (st.isDirectory()) {
      if (path.basename(full) === 'private') return;
      for (const name of fs.readdirSync(full)) walk(path.join(rel, name));
      return;
    }
    const ext = path.extname(full).toLowerCase();
    if (BIN_SCAN_SKIP.has(ext)) return;
    const buf = fs.readFileSync(full);
    const text = ext === '.pdf' || buf.includes(0)
      ? buf.toString('latin1').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ')
      : buf.toString('utf8');
    findings.push(...scanText(text, rel));
  }
  walk('content');
  walk('site');
  return findings;
}

async function probeSshBatch(vpsHost) {
  if (!vpsHost || !/^[A-Za-z0-9._-]+(?:\x40)[A-Za-z0-9._-]+$/.test(vpsHost)) return false;
  try {
    await execFileAsync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=3', vpsHost, 'true'], { timeout: 4500 });
    return true;
  } catch {
    return false;
  }
}

function readJsonBody(req, maxBytes = 35 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('请求体过大（上限 35 MB）'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('JSON 格式无效'));
      }
    });
    req.on('error', reject);
  });
}

function decodeBase64Payload(dataBase64) {
  const str = String(dataBase64 || '');
  const comma = str.indexOf(',');
  const clean = str.startsWith('data:') && comma >= 0 ? str.slice(comma + 1) : str;
  return Buffer.from(clean, 'base64');
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function serveSafeFile(res, baseDir, relPath, injectToken = '') {
  const root = fs.realpathSync(baseDir);
  const segments = relPath.split('/').filter(Boolean);
  if (segments.some(s => s.startsWith('.') || s.includes('..'))) {
    res.writeHead(404); res.end(); return;
  }
  const candidate = path.join(root, ...segments);
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
    res.writeHead(404); res.end(); return;
  }
  const real = fs.realpathSync(candidate);
  if (!real.startsWith(root + path.sep)) {
    res.writeHead(404); res.end(); return;
  }
  const ext = path.extname(real).toLowerCase();
  const mime = UI_MIME.get(ext);
  if (!mime) {
    res.writeHead(404); res.end(); return;
  }
  let buf = fs.readFileSync(real);
  if (injectToken && ext === '.html') {
    let html = buf.toString('utf8');
    const meta = `<meta name="studio-token" content="${injectToken}">`;
    html = html.includes('</head>') ? html.replace('</head>', `  ${meta}\n</head>`) : `${meta}\n${html}`;
    buf = Buffer.from(html, 'utf8');
  }
  res.writeHead(200, {
    'Content-Type': mime,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': buf.length,
  });
  res.end(buf);
}

export async function createStudioServer({
  repoDir = DEFAULT_REPO,
  uiDir = DEFAULT_UI_DIR,
  port = 0,
  token = randomBytes(24).toString('hex'),
} = {}) {
  const contentDir = path.join(repoDir, 'content');
  const siteDir = path.join(repoDir, 'site');
  fs.mkdirSync(path.join(contentDir, 'notes'), { recursive: true });
  fs.mkdirSync(path.join(contentDir, 'private'), { recursive: true });
  fs.mkdirSync(path.join(contentDir, 'pdfs'), { recursive: true });
  fs.mkdirSync(path.join(contentDir, 'images'), { recursive: true });

  // Ensure initial build is fresh
  await buildSite({ contentDir, siteDir, gamesRoot: repoDir, quiet: true });

  // Start real embedded relay preview server on loopback
  const previewRelay = createRelayServer({
    host: '127.0.0.1',
    port: 0,
    heartbeatMs: 0,
    joinTimeoutMs: 0,
  });
  const previewAddr = await previewRelay.start();
  const previewOrigin = `http://127.0.0.1:${previewAddr.port}`;

  async function rebuildQuiet() {
    return buildSite({ contentDir, siteDir, gamesRoot: repoDir, quiet: true });
  }

  function resolveBoxDir(box) {
    if (box !== 'notes' && box !== 'private') throw new Error('box 必须是 notes 或 private');
    return path.join(contentDir, box);
  }

  function validateMdFilename(file) {
    const base = path.basename(String(file || ''));
    if (!base || base !== file || !base.endsWith('.md') || base.startsWith('.')) {
      throw new Error('无效的笔记文件名');
    }
    return base;
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const { pathname } = url;

      // Static routes: /, /studio/*, /site/*, /files/*
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (pathname === '/') {
          res.writeHead(302, { Location: '/studio/' });
          res.end();
          return;
        }
        if (pathname === '/studio' || pathname === '/studio/') {
          return serveSafeFile(res, uiDir, 'index.html', token);
        }
        if (pathname.startsWith('/studio/')) {
          return serveSafeFile(res, uiDir, decodeURIComponent(pathname.slice('/studio/'.length)));
        }
        if (pathname.startsWith('/site/')) {
          return serveSafeFile(res, siteDir, decodeURIComponent(pathname.slice('/site/'.length)));
        }
        if (pathname.startsWith('/files/')) {
          return serveSafeFile(res, siteDir, decodeURIComponent(pathname.slice(1)));
        }
      }

      if (!pathname.startsWith('/api/')) {
        res.writeHead(404); res.end(); return;
      }

      // Token guard on all /api/* routes
      if (req.headers['x-studio-token'] !== token) {
        return sendJson(res, 403, { ok: false, error: '无效的本地会话令牌（请刷新窗口）' });
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        const cfg = readStudioConfig(repoDir);
        const site = JSON.parse(fs.readFileSync(path.join(contentDir, 'site.json'), 'utf8'));
        const toolbox = JSON.parse(fs.readFileSync(path.join(contentDir, 'toolbox.json'), 'utf8'));
        const games = JSON.parse(fs.readFileSync(path.join(contentDir, 'games.json'), 'utf8'));
        const notes = listAllNotes(contentDir);
        const pdfs = listPdfs(contentDir).map(name => {
          const st = fs.statSync(path.join(contentDir, 'pdfs', name));
          return { name, size: formatBytes(st.size), bytes: st.size };
        });
        const images = listImages(contentDir).map(name => {
          const st = fs.statSync(path.join(contentDir, 'images', name));
          const stem = name.replace(/\.[^.]+$/, '');
          return {
            name,
            url: `/files/images/${name}`,
            size: formatBytes(st.size),
            markdown: `![${stem}](/files/images/${name})`,
          };
        });
        const sshKeyReady = cfg.vpsHost ? await probeSshBatch(cfg.vpsHost) : false;
        return sendJson(res, 200, {
          ok: true,
          repoDir: toTildePath(repoDir),
          previewOrigin,
          site,
          toolbox,
          games,
          notes,
          pdfs,
          images,
          deploy: { vpsHost: cfg.vpsHost || '', sshKeyReady },
        });
      }

      if (req.method === 'GET' && pathname === '/api/note') {
        const box = url.searchParams.get('box') || 'notes';
        const file = validateMdFilename(url.searchParams.get('file'));
        const dir = resolveBoxDir(box);
        const full = path.join(dir, file);
        if (!fs.existsSync(full)) return sendJson(res, 404, { ok: false, error: '找不到该笔记文件' });
        const note = readNoteEntry(dir, box, file);
        return sendJson(res, 200, {
          ok: true,
          note,
          command: `cat ${shellQuote(`content/${box}/${file}`)}`,
        });
      }

      if (req.method !== 'POST') {
        return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      }

      const body = await readJsonBody(req);

      if (pathname === '/api/note/create') {
        const category = String(body.category || 'ai').trim();
        if (!CATEGORIES.includes(category)) throw new Error(`分类必须是 ${CATEGORIES.join(' / ')} 之一`);
        const title = String(body.title || '').trim();
        if (!title) throw new Error('请输入笔记标题');
        const box = body.box === 'private' ? 'private' : 'notes';
        const draft = toBool(body.draft);
        const pdf = body.pdf ? path.basename(String(body.pdf).trim()) : '';
        const slug = String(body.slug || '').trim() || makeSlug(title);
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug === 'category') {
          throw new Error('slug 只能用小写字母、数字和连字符，且不能为 category');
        }

        let file;
        let cmd;
        if (box === 'notes') {
          const created = createNote({ root: repoDir, category, title, slug, pdf, draft });
          file = path.basename(created.file);
          const args = ['node', 'tools/new-note.mjs', category, shellQuote(title), '--slug', slug];
          if (pdf) args.push('--pdf', shellQuote(pdf));
          if (draft) args.push('--draft');
          cmd = args.join(' ');
        } else {
          const date = todayStr();
          file = `${date}-${slug}.md`;
          const target = path.join(contentDir, 'private', file);
          if (fs.existsSync(target)) throw new Error(`私密箱里已有同名文件：${file}`);
          fs.writeFileSync(target, noteSource({ category, title, slug, date, pdf, draft: true }), { flag: 'wx' });
          cmd = `vim ${shellQuote(`content/private/${file}`)}`;
        }
        await rebuildQuiet();
        const note = readNoteEntry(resolveBoxDir(box), box, file);
        return sendJson(res, 200, { ok: true, file, slug, box, note, command: cmd });
      }

      if (pathname === '/api/note/save') {
        const box = body.box === 'private' ? 'private' : 'notes';
        const targetBox = body.targetBox === 'private' ? 'private' : (body.targetBox === 'notes' ? 'notes' : box);
        const file = validateMdFilename(body.file);
        const srcPath = path.join(resolveBoxDir(box), file);
        if (!fs.existsSync(srcPath)) throw new Error('原笔记文件不存在');
        const meta = body.meta || {};
        if (!meta.title || !String(meta.title).trim()) throw new Error('标题不能为空');
        if (!CATEGORIES.includes(String(meta.category || '').trim())) throw new Error('分类无效');
        const slug = String(meta.slug || '').trim() || makeSlug(meta.title);
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug === 'category') {
          throw new Error('slug 只能包含小写字母、数字和连字符（且不能为 category）');
        }
        const date = /^\d{4}-\d{2}-\d{2}$/.test(String(meta.date || '')) ? String(meta.date) : todayStr();
        const updated = meta.updated && /^\d{4}-\d{2}-\d{2}$/.test(String(meta.updated)) ? String(meta.updated) : todayStr();
        const content = `${serializeFrontmatter({ ...meta, slug, date, updated })}\n\n${String(body.body ?? '').replace(/^\n+/, '')}`;
        const dstPath = path.join(resolveBoxDir(targetBox), file);
        if (targetBox !== box && fs.existsSync(dstPath)) throw new Error(`目标目录已存在同名文件：${file}`);
        fs.writeFileSync(dstPath, content.endsWith('\n') ? content : content + '\n', 'utf8');
        if (targetBox !== box) fs.unlinkSync(srcPath);
        const buildResult = await rebuildQuiet();
        const cmd = targetBox !== box
          ? `mv ${shellQuote(`content/${box}/${file}`)} ${shellQuote(`content/${targetBox}/${file}`)} && node tools/build-site.mjs`
          : `node tools/build-site.mjs`;
        return sendJson(res, 200, { ok: true, file, box: targetBox, slug, buildResult, command: cmd });
      }

      if (pathname === '/api/note/delete') {
        const box = body.box === 'private' ? 'private' : 'notes';
        const file = validateMdFilename(body.file);
        const full = path.join(resolveBoxDir(box), file);
        if (!fs.existsSync(full)) throw new Error('文件不存在');
        // Move to macOS ~/.Trash when available so accidental deletes are recoverable!
        const trashDir = path.join(os.homedir(), '.Trash');
        if (fs.existsSync(trashDir)) {
          fs.renameSync(full, path.join(trashDir, `${Date.now()}-${file}`));
        } else {
          fs.unlinkSync(full);
        }
        await rebuildQuiet();
        return sendJson(res, 200, {
          ok: true,
          command: `rm ${shellQuote(`content/${box}/${file}`)} && node tools/build-site.mjs`,
        });
      }

      if (pathname === '/api/note/render') {
        const rendered = renderMarkdown(String(body.body ?? ''));
        return sendJson(res, 200, {
          ok: true,
          html: rendered.html,
          hasMath: rendered.hasMath,
          toc: rendered.toc,
        });
      }

      if (pathname === '/api/upload/image') {
        const rawName = sanitizeBaseName(body.name || 'image.png', '.png');
        if (!/\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(rawName)) {
          throw new Error('仅支持 png / jpg / gif / webp / avif / svg 图片');
        }
        const buf = decodeBase64Payload(body.dataBase64);
        if (!buf.length) throw new Error('图片内容为空');
        const dated = /^\d{4}-\d{2}-\d{2}-/.test(rawName) ? rawName : `${todayStr()}-${rawName}`;
        let finalName = dated;
        let n = 2;
        while (fs.existsSync(path.join(contentDir, 'images', finalName))) {
          const ext = path.extname(dated);
          finalName = `${dated.slice(0, -ext.length)}-${n++}${ext}`;
        }
        const dst = path.join(contentDir, 'images', finalName);
        fs.writeFileSync(dst, buf);
        await rebuildQuiet();
        const alt = String(body.alt || finalName.replace(/\.[^.]+$/, '')).trim();
        const urlPath = `/files/images/${finalName}`;
        return sendJson(res, 200, {
          ok: true,
          name: finalName,
          url: urlPath,
          size: formatBytes(buf.length),
          markdown: `![${alt}](${urlPath})`,
          command: `cp ${shellQuote(body.name || finalName)} ${shellQuote(`content/images/${finalName}`)} && node tools/build-site.mjs`,
        });
      }

      if (pathname === '/api/upload/pdf') {
        const rawName = sanitizeBaseName(body.name || 'document.pdf', '.pdf');
        if (!/\.pdf$/i.test(rawName)) throw new Error('仅支持 .pdf 文件');
        const buf = decodeBase64Payload(body.dataBase64);
        if (!buf.length) throw new Error('PDF 内容为空');
        const dst = path.join(contentDir, 'pdfs', rawName);
        fs.writeFileSync(dst, buf);
        let createdNote = null;
        let cmd = `cp ${shellQuote(rawName)} ${shellQuote(`content/pdfs/${rawName}`)}`;
        if (body.createNote) {
          const category = CATEGORIES.includes(body.category) ? body.category : 'college';
          const title = String(body.title || rawName.replace(/\.pdf$/i, '')).trim();
          const created = createNote({ root: repoDir, category, title, pdf: rawName });
          createdNote = { file: path.basename(created.file), slug: created.slug, box: 'notes' };
          cmd += ` && node tools/new-note.mjs ${category} ${shellQuote(title)} --pdf ${shellQuote(rawName)}`;
        }
        await rebuildQuiet();
        cmd += ' && node tools/build-site.mjs';
        return sendJson(res, 200, {
          ok: true,
          name: rawName,
          size: formatBytes(buf.length),
          createdNote,
          command: cmd,
        });
      }

      if (pathname === '/api/config/save') {
        const target = String(body.target || '');
        if (!['site', 'toolbox', 'games'].includes(target)) throw new Error('无效的配置文件目标');
        if (!body.data || typeof body.data !== 'object') throw new Error('配置内容无效');
        const file = path.join(contentDir, `${target}.json`);
        const prev = fs.readFileSync(file, 'utf8');
        fs.writeFileSync(file, JSON.stringify(body.data, null, 2) + '\n', 'utf8');
        try {
          await rebuildQuiet();
        } catch (err) {
          fs.writeFileSync(file, prev, 'utf8');
          throw err;
        }
        return sendJson(res, 200, {
          ok: true,
          command: `vim content/${target}.json && node tools/build-site.mjs`,
        });
      }

      if (pathname === '/api/build') {
        const t0 = performance.now();
        const buildResult = await rebuildQuiet();
        const findings = runPrivacyCheck(repoDir);
        const durationMs = Math.round(performance.now() - t0);
        return sendJson(res, 200, {
          ok: true,
          clean: findings.length === 0,
          findings,
          buildResult,
          summary: `${buildResult.notes.length} 篇公开笔记 · ${buildResult.pdfs.length} 个 PDF · ${buildResult.drafts.length} 篇草稿`,
          durationMs,
          command: './tools/publish-site.sh',
        });
      }

      if (pathname === '/api/deploy') {
        const cfg = readStudioConfig(repoDir);
        const vpsHost = String(body.vpsHost ?? cfg.vpsHost ?? '').trim();
        if (!vpsHost || !/^[A-Za-z0-9._-]+(?:\x40)[A-Za-z0-9._-]+$/.test(vpsHost)) {
          throw new Error('请先填写服务器 SSH 地址（格式：用户名@服务器地址 或 SSH 别名）');
        }
        saveStudioConfig({ ...cfg, vpsHost });

        await rebuildQuiet();
        const findings = runPrivacyCheck(repoDir);
        if (findings.length) {
          return sendJson(res, 400, {
            ok: false,
            error: `隐私检查拦下了 ${findings.length} 处敏感内容（${findings[0].file}:${findings[0].line} ${findings[0].rule}），请清理后再发布`,
            findings,
          });
        }

        const withServer = toBool(body.withServer);
        const flagStr = withServer ? ' --with-server' : '';
        const restartStr = withServer ? ` && ssh ${shellQuote(vpsHost)} 'sudo systemctl restart house-relay && systemctl is-active house-relay'` : '';
        const fullCmd = `HOUSE_VPS_HOST=${shellQuote(vpsHost)} ./tools/publish-site.sh${flagStr}${restartStr}`;
        const sshKeySetupCommand = `ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519 2>/dev/null || true; ssh-copy-id ${shellQuote(vpsHost)}`;

        const batchReady = body.mode !== 'terminal' && await probeSshBatch(vpsHost);
        if (batchReady) {
          const args = ['./tools/publish-site.sh', ...(withServer ? ['--with-server'] : [])];
          const { stdout, stderr } = await execFileAsync('bash', args, {
            cwd: repoDir,
            env: { ...process.env, HOUSE_VPS_HOST: vpsHost },
            timeout: 60000,
          });
          if (withServer) {
            await execFileAsync('ssh', [vpsHost, 'sudo systemctl restart house-relay && systemctl is-active house-relay'], { timeout: 20000 });
          }
          return sendJson(res, 200, {
            ok: true,
            method: 'ssh-batch',
            output: `${stdout}${stderr}`.trim(),
            command: fullCmd,
            sshKeySetupCommand,
          });
        }

        // Launch macOS Terminal.app with the exact visible command so user can type password & learn the command
        const termCmd = `cd ${shellQuote(repoDir)} && ${fullCmd}`;
        const osa = `tell application "Terminal"
  activate
  do script ${JSON.stringify(termCmd)}
end tell`;
        execFileSync('osascript', ['-e', osa]);
        return sendJson(res, 200, {
          ok: true,
          method: 'terminal-opened',
          command: fullCmd,
          sshKeySetupCommand,
        });
      }

      if (pathname === '/api/open-external') {
        const target = String(body.target || 'browser');
        if (target === 'finder') {
          execFileSync('open', [path.join(repoDir, 'content')]);
          return sendJson(res, 200, { ok: true, command: `open ${shellQuote(toTildePath(path.join(repoDir, 'content')))}` });
        }
        if (target === 'terminal') {
          execFileSync('open', ['-a', 'Terminal', repoDir]);
          return sendJson(res, 200, { ok: true, command: `cd ${shellQuote(toTildePath(repoDir))}` });
        }
        const rawUrl = String(body.url || previewOrigin);
        if (!/^https?:\/\/127\.0\.0\.1:\d+\b/.test(rawUrl)) throw new Error('仅允许打开本地预览地址');
        execFileSync('open', [rawUrl]);
        return sendJson(res, 200, { ok: true, command: `open ${shellQuote(rawUrl)}` });
      }

      return sendJson(res, 404, { ok: false, error: '未知接口' });
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: error.message || '操作失败' });
    }
  });

  const address = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server.address()));
  });

  return {
    port: address.port,
    token,
    url: `http://127.0.0.1:${address.port}/studio/`,
    previewOrigin,
    async close() {
      await new Promise(resolve => server.close(() => resolve()));
      await previewRelay.stop?.() ?? await previewRelay.close?.();
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let repoDir = DEFAULT_REPO;
  let port = 0;
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 2) {
    if (args[i] === '--repo' && args[i + 1]) repoDir = path.resolve(args[i + 1]);
    else if (args[i] === '--port' && args[i + 1]) port = Number(args[i + 1]) || 0;
  }
  createStudioServer({ repoDir, port }).then(studio => {
    // Line read by Swift parent process to know when the server is ready
    process.stdout.write(`STUDIO_READY ${studio.url}\n`);
    const shutdown = () => {
      studio.close().finally(() => process.exit(0));
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }).catch(err => {
    process.stderr.write(`STUDIO_ERROR ${err.message}\n`);
    process.exit(1);
  });
}
