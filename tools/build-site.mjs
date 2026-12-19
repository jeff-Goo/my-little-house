#!/usr/bin/env node
/**
 * Notebook J · 静态站点生成器
 *
 * 纯 Node 22+ 内置模块 + 本地 site/vendor/katex（构建时渲染公式，页面零公式脚本）。
 *
 *   node tools/build-site.mjs
 *
 * 只重建下列受管理的输出，绝不触碰 site/house、site/assets、site/vendor 以及
 * 手写源文件 site/style.css、site/app.js、site/favicon.svg：
 *   site/index.html  site/notes/  site/toolbox/  site/games/  site/about/  site/files/
 *   site/search-index.json  site/feed.xml  site/robots.txt
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const katex = require('../site/vendor/katex/katex.min.js');

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

export const MANAGED_DIRS = ['notes', 'toolbox', 'games', 'about', 'files'];
export const MANAGED_FILES = ['index.html', 'search-index.json', 'feed.xml', 'robots.txt'];
export const PROTECTED_ENTRIES = new Set(['house', 'assets', 'vendor', 'style.css', 'app.js', 'favicon.svg']);

const GAME_COPIES = [
  { id: 'snake', files: [['snake/index.html', 'index.html'], ['snake/ai.js', 'ai.js']] },
  { id: 'mario', files: [['mario/index.html', 'index.html'], ['mario/game.js', 'game.js'], ['mario/main.js', 'main.js']] },
  { id: 'gc', files: [['Garbage Collector.html', 'index.html']], transform: stripExternalFonts },
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/* ================================================================
 * 1. 小工具
 * ================================================================ */

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => HTML_ESCAPES[ch]);
}

const XML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
export function escapeXml(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[&<>"']/g, ch => XML_ESCAPES[ch]);
}

export function slugify(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '-')
    .replace(/[^\p{L}\p{N}_-]+/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function formatSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function localDate(date) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function rfc822(date) {
  return new Date(`${date}T08:00:00+08:00`).toUTCString();
}

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function log(quiet, ...args) {
  if (!quiet) console.log(...args);
}

/* ================================================================
 * 2. Frontmatter（YAML 精简子集）
 * ================================================================ */

function parseScalar(raw) {
  const v = String(raw).trim();
  if ((v.startsWith('"') && v.endsWith('"') && v.length >= 2) || (v.startsWith("'") && v.endsWith("'") && v.length >= 2)) {
    return v.slice(1, -1);
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  return v;
}

function parseValue(raw) {
  const v = raw.trim();
  if (v.startsWith('[') && v.endsWith(']')) {
    return v.slice(1, -1).split(',').map(parseScalar).filter(item => item !== '');
  }
  return parseScalar(v);
}

export function parseFrontmatter(source) {
  const text = String(source).replace(/^\uFEFF/, '');
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return { data: {}, body: text };
  const data = {};
  let lastKey = null;
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const item = /^[ \t]+-[ \t]+(.*)$/.exec(line);
    if (item && lastKey) {
      if (!Array.isArray(data[lastKey])) data[lastKey] = [];
      const value = parseScalar(item[1]);
      if (value !== '') data[lastKey].push(value);
      continue;
    }
    const kv = /^([A-Za-z_][\w-]*)[ \t]*:[ \t]*(.*)$/.exec(line);
    if (!kv) continue;
    lastKey = kv[1];
    data[lastKey] = kv[2].trim() === '' ? '' : parseValue(kv[2]);
  }
  return { data, body: text.slice(match[0].length) };
}

function toList(value) {
  if (Array.isArray(value)) return value.map(v => String(v).trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) return value.split(/[,，]/).map(v => v.trim()).filter(Boolean);
  return [];
}

function toBool(value) {
  return value === true || value === 'true' || value === 'yes';
}

/* ================================================================
 * 3. 构建时代码高亮
 * ================================================================ */

const KW = words => new RegExp('\\b(?:' + words.trim().split(/\s+/).join('|') + ')\\b', 'y');
const IDENT = [null, /[A-Za-z_$][\w$]*/y];
const SPACE = [null, /\s+/y];
const NUMBER = ['number', /\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?[nfFlLuU]?)\b/y];
const FN = ['fn', /[A-Za-z_$][\w$]*(?=\s*\()/y];

/** 双引号字符串里的 $VAR / ${VAR} 也单独着色（单引号字符串在 shell 里不展开变量）。 */
function shellStringInner(token) {
  const escaped = escapeHtml(token);
  if (!token.startsWith('"')) return escaped;
  return escaped.replace(/\$\{[^}\n]*\}|\$[A-Za-z_]\w*/g, v => `<span class="tok-var">${v}</span>`);
}

const JS_KEYWORDS = 'async await break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch throw try typeof var void while with yield';

function jsSpec(extraKeywords = '') {
  return [
    ['comment', /\/\/[^\n]*|\/\*[\s\S]*?\*\//y],
    ['string', /`(?:\\[\s\S]|[^`\\])*`|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/y],
    ['keyword', KW(JS_KEYWORDS + ' ' + extraKeywords)],
    ['literal', KW('true false null undefined NaN Infinity this')],
    NUMBER,
    FN,
    ['type', /\b[A-Z][\w$]*/y],
    IDENT,
    SPACE,
  ];
}

const LANG_SPECS = {
  js: jsSpec(),
  ts: jsSpec('interface type enum implements declare readonly namespace abstract private protected public as keyof satisfies'),
  py: [
    ['comment', /#[^\n]*/y],
    ['string', /[rRbBuUfF]{0,2}(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/y],
    ['meta', /@[A-Za-z_][\w.]*/y],
    ['keyword', KW('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case')],
    ['literal', KW('True False None self cls')],
    ['builtin', KW('print len range enumerate zip map filter sorted reversed sum min max abs round int float str bool list dict set tuple open isinstance type super')],
    NUMBER,
    FN,
    IDENT,
    SPACE,
  ],
  sh: [
    ['comment', /(?<![^\s;|&(])#[^\n]*/y],
    ['string', /"(?:\\[\s\S]|[^"\\])*"|'[^']*'/y, shellStringInner],
    ['var', /\$\{[^}\n]*\}|\$[A-Za-z_]\w*|\$[@#?$!*0-9-]/y],
    ['keyword', KW('if then else elif fi for while until do done case esac in function return local export select break continue')],
    ['builtin', KW('echo printf cd pwd ls cat grep sed awk find chmod chown mkdir rm rmdir cp mv ln touch tar ssh scp rsync curl wget git node npm npx python3 python pip source set unset alias stat xattr head tail sudo exit test read env which xargs sort uniq wc kill exec trap shift')],
    ['attr', /(?<=\s)--?[A-Za-z][\w-]*/y],
    ['number', /\b\d+\b/y],
    [null, /[A-Za-z_][\w.-]*/y],
    SPACE,
  ],
  c: [
    ['comment', /\/\/[^\n]*|\/\*[\s\S]*?\*\//y],
    ['meta', /#[ \t]*[A-Za-z]+[^\n]*/y],
    ['string', /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/y],
    ['keyword', KW('break case catch class const constexpr continue default delete do else enum extern for goto if inline namespace new noexcept operator private protected public return sizeof static static_cast struct switch template this throw try typedef typename union using virtual volatile while')],
    ['type', KW('auto void bool char short int long float double signed unsigned size_t ssize_t uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t std string vector FILE')],
    ['literal', KW('true false NULL nullptr')],
    NUMBER,
    FN,
    IDENT,
    SPACE,
  ],
  tex: [
    ['comment', /(?<!\\)%[^\n]*/y],
    ['type', /(?<=\\(?:begin|end)\{)[^}\n]+/y],
    ['cmd', /\\(?:[A-Za-z@]+\*?|[^A-Za-z\s])/y],
    ['punct', /[{}[\]&^_$]/y],
    ['number', /\d+(?:\.\d+)?/y],
    [null, /[A-Za-z]+/y],
    SPACE,
  ],
  json: [
    ['attr', /"(?:\\.|[^"\\\n])*"(?=\s*:)/y],
    ['string', /"(?:\\.|[^"\\\n])*"/y],
    ['literal', KW('true false null')],
    ['number', /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y],
    SPACE,
  ],
};

const LANG_ALIASES = {
  js: 'js', javascript: 'js', mjs: 'js', cjs: 'js', jsx: 'js',
  ts: 'ts', typescript: 'ts', tsx: 'ts',
  py: 'py', python: 'py', python3: 'py',
  sh: 'sh', bash: 'sh', zsh: 'sh', shell: 'sh', console: 'sh',
  c: 'c', h: 'c', cpp: 'c', 'c++': 'c', cc: 'c', hpp: 'c', cxx: 'c',
  tex: 'tex', latex: 'tex',
  json: 'json', jsonc: 'json',
};

const LANG_LABELS = {
  js: 'JavaScript', javascript: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JSX',
  ts: 'TypeScript', typescript: 'TypeScript', tsx: 'TSX',
  py: 'Python', python: 'Python', python3: 'Python',
  sh: 'Shell', bash: 'Bash', zsh: 'Zsh', shell: 'Shell', console: 'Terminal',
  c: 'C', h: 'C', cpp: 'C++', 'c++': 'C++', cc: 'C++', hpp: 'C++', cxx: 'C++',
  tex: 'LaTeX', latex: 'LaTeX', json: 'JSON', jsonc: 'JSON',
  md: 'Markdown', markdown: 'Markdown', text: 'Text', txt: 'Text', typst: 'Typst',
  html: 'HTML', css: 'CSS', yaml: 'YAML', yml: 'YAML', diff: 'Diff',
};

export function highlightCode(code, lang = '') {
  const spec = LANG_SPECS[LANG_ALIASES[String(lang).toLowerCase()]];
  if (!spec) return escapeHtml(code);
  let out = '';
  let plain = '';
  let i = 0;
  const flush = () => {
    if (plain) { out += escapeHtml(plain); plain = ''; }
  };
  outer: while (i < code.length) {
    for (const [cls, re, inner] of spec) {
      re.lastIndex = i;
      const m = re.exec(code);
      if (m && m[0].length) {
        if (cls) {
          flush();
          out += `<span class="tok-${cls}">${inner ? inner(m[0]) : escapeHtml(m[0])}</span>`;
        } else {
          plain += m[0];
        }
        i += m[0].length;
        continue outer;
      }
    }
    plain += code[i++];
  }
  flush();
  return out;
}

function codeBlockHtml(code, info) {
  const lang = (String(info).trim().split(/\s+/)[0] || '').toLowerCase().replace(/[^a-z0-9+#_-]/g, '');
  const label = LANG_LABELS[lang] || (lang ? lang.toUpperCase() : '代码');
  const langAttr = lang ? ` data-lang="${escapeHtml(lang)}"` : '';
  const codeClass = lang ? ` class="language-${escapeHtml(lang)}"` : '';
  return `<figure class="code-block"${langAttr}><div class="code-head"><span class="code-lang">${escapeHtml(label)}</span>`
    + `<button type="button" class="code-copy">复制代码</button></div>`
    + `<pre><code${codeClass}>${highlightCode(code, lang)}</code></pre></figure>`;
}

/* ================================================================
 * 4. Markdown + KaTeX
 * ================================================================ */

const PH = (kind, n) => `\uE000${kind}${n}\uE001`;
const PH_RE = /\uE000([A-Z])(\d+)\uE001/g;
const BLOCK_PH_RE = /^\uE000([BD])(\d+)\uE001$/;
const LIST_RE = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const HR_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const TABLE_DELIM_RE = /^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/;

const CALLOUT_ICONS = {
  note: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 7.2v4M8 4.9v.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  tip: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.6 10.4A4.6 4.6 0 1 1 10.4 10.4c-.5.4-.8 1-.8 1.6H6.4c0-.6-.3-1.2-.8-1.6z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M6.4 14h3.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  important: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5A1.5 1.5 0 0 1 4 2h8a1.5 1.5 0 0 1 1.5 1.5v6A1.5 1.5 0 0 1 12 11H7l-3 3v-3H4a1.5 1.5 0 0 1-1.5-1.5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 4.6v3M8 9.3v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  warning: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8 15 14H1z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 6.2v3.6M8 11.7v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
};
const CALLOUT_TYPES = {
  note: { cls: 'note', title: '说明' },
  tip: { cls: 'tip', title: '小提示' },
  important: { cls: 'important', title: '重要' },
  warning: { cls: 'warning', title: '注意' },
  caution: { cls: 'warning', title: '警告' },
};

function renderTex(tex, displayMode) {
  try {
    return katex.renderToString(tex.trim(), { displayMode, throwOnError: false, strict: 'ignore', output: 'htmlAndMathml' });
  } catch {
    return `<code class="math-error">${escapeHtml(tex)}</code>`;
  }
}

function indentWidth(text) {
  return text.replace(/\t/g, '    ').length;
}

function leadingIndent(line) {
  return indentWidth(/^[ \t]*/.exec(line)[0]);
}

function dedent(line, n) {
  return line.replace(new RegExp(`^ {0,${n}}`), '');
}

function safeUrl(escapedUrl) {
  const url = escapedUrl.trim();
  if (/^(?:https?:\/\/|mailto:|\/|#|\.{1,2}\/)/i.test(url)) return url;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) return url; // 相对路径
  return '';
}

function renderInline(text) {
  let h = escapeHtml(text);
  h = h.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^"]*?)&quot;)?\)/g, (all, alt, src, title) => {
    const url = safeUrl(src);
    if (!url) return alt;
    return `<img src="${url}" alt="${alt}"${title ? ` title="${title}"` : ''} loading="lazy" decoding="async">`;
  });
  h = h.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;([^"]*?)&quot;)?\)/g, (all, label, href, title) => {
    const url = safeUrl(href);
    if (!url) return label;
    const external = /^https?:\/\//i.test(url) ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `<a href="${url}"${title ? ` title="${title}"` : ''}${external}>${label}</a>`;
  });
  h = h.replace(/&lt;(https?:\/\/[^\s&]+)&gt;/g, (all, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
  h = h.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>');
  h = h.replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, '$1<strong>$2</strong>');
  h = h.replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]*?[^\s*])?\*(?![*\w])/g, (all, pre, body) => (body === undefined ? all : `${pre}<em>${body}</em>`));
  h = h.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
  h = h.replace(/&lt;kbd&gt;([\s\S]*?)&lt;\/kbd&gt;/g, '<kbd>$1</kbd>');
  h = h.replace(/&lt;br\s*\/?&gt;/g, '<br>');
  h = h.replace(/(?: {2,}|\\)\n/g, '<br>\n');
  return h;
}

function plainInline(text, ctx) {
  return String(text)
    .replace(PH_RE, (all, kind, n) => ctx.store[Number(n)]?.raw ?? '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`]+/g, '')
    .replace(/<[^>]+>/g, '')
    .trim();
}

function isBlockStart(line) {
  const t = line.trim();
  return HEADING_RE.test(line) || t.startsWith('>') || HR_RE.test(line) || BLOCK_PH_RE.test(t) || LIST_RE.test(line);
}

function isTableStart(lines, i) {
  return lines[i].includes('|') && i + 1 < lines.length && TABLE_DELIM_RE.test(lines[i + 1]) && lines[i + 1].includes('-');
}

function splitRow(row) {
  let s = row.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
}

function renderTable(lines, start) {
  const header = splitRow(lines[start]);
  const aligns = splitRow(lines[start + 1]).map(cell => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    return left && right ? 'center' : right ? 'right' : left ? 'left' : '';
  });
  let i = start + 2;
  const rows = [];
  while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(splitRow(lines[i++]));
  const attr = n => (aligns[n] ? ` style="text-align:${aligns[n]}"` : '');
  const head = header.map((cell, n) => `<th${attr(n)}>${renderInline(cell)}</th>`).join('');
  const body = rows.map(row => '<tr>' + header.map((_, n) => `<td${attr(n)}>${renderInline(row[n] ?? '')}</td>`).join('') + '</tr>').join('\n');
  return { html: `<div class="table-wrap"><table>\n<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody>\n</table></div>`, next: i };
}

function renderList(lines, start, ctx) {
  const first = LIST_RE.exec(lines[start]);
  const baseIndent = indentWidth(first[1]);
  const ordered = /\d/.test(first[2]);
  const startNum = ordered ? parseInt(first[2], 10) : 1;
  const items = [];
  let current = null;
  let loose = false;
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      if (j >= lines.length) break;
      const nm = LIST_RE.exec(lines[j]);
      const ind = leadingIndent(lines[j]);
      if (nm && ind === baseIndent && /\d/.test(nm[2]) === ordered) {
        loose = true;
        i = j;
        continue;
      }
      if (current && ind >= current.contentIndent) {
        current.lines.push('');
        i = j;
        continue;
      }
      break;
    }
    const m = LIST_RE.exec(line);
    const ind = leadingIndent(line);
    if (m && ind === baseIndent) {
      if (/\d/.test(m[2]) !== ordered) break;
      current = { lines: [m[3]], contentIndent: ind + m[2].length + 1 };
      items.push(current);
      i++;
      continue;
    }
    if (current && ind > baseIndent) {
      current.lines.push(dedent(line, current.contentIndent));
      i++;
      continue;
    }
    if (current && !m && !isBlockStart(line) && current.lines[current.lines.length - 1] !== '') {
      current.lines.push(line.trim());
      i++;
      continue;
    }
    break;
  }
  const html = items.map(item => {
    let task = null;
    const tm = /^\[([ xX])\][ \t]+(.*)$/.exec(item.lines[0]);
    if (tm) {
      task = tm[1] !== ' ';
      item.lines[0] = tm[2];
    }
    let body = renderBlocks(item.lines, ctx);
    if (!loose) body = body.replace(/^<p>([\s\S]*?)<\/p>/, '$1');
    const cls = task === null ? '' : ' class="task"';
    const box = task === null ? '' : `<input type="checkbox" disabled${task ? ' checked' : ''}> `;
    return `<li${cls}>${box}${body}</li>`;
  }).join('\n');
  const tag = ordered ? 'ol' : 'ul';
  const startAttr = ordered && startNum !== 1 ? ` start="${startNum}"` : '';
  return { html: `<${tag}${startAttr}>\n${html}\n</${tag}>`, next: i };
}

function renderBlocks(lines, ctx) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { i++; continue; }

    let m = BLOCK_PH_RE.exec(trimmed);
    if (m) {
      if (m[1] === 'D') {
        // data-tex 保留公式源码，前端可以一键「复制 LaTeX」
        const tex = String(ctx.store[Number(m[2])]?.raw ?? '').replace(/\uE000[A-Z]\d+\uE001/g, '');
        out.push(`<div class="math-block" data-tex="${escapeHtml(tex)}">${trimmed}</div>`);
      } else {
        out.push(trimmed);
      }
      i++;
      continue;
    }

    m = HEADING_RE.exec(line);
    if (m) {
      const level = Math.min(6, Math.max(2, m[1].length));
      const text = m[2];
      const plain = plainInline(text, ctx);
      let id = slugify(plain) || 'section';
      if (ctx.ids.has(id)) {
        let n = 2;
        while (ctx.ids.has(`${id}-${n}`)) n++;
        id = `${id}-${n}`;
      }
      ctx.ids.add(id);
      if (level === 2 || level === 3) ctx.toc.push({ level, id, text: plain });
      out.push(`<h${level} id="${escapeHtml(id)}">${renderInline(text)}<a class="heading-anchor" href="#${escapeHtml(id)}" aria-hidden="true" tabindex="-1">#</a></h${level}>`);
      i++;
      continue;
    }

    if (HR_RE.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const inner = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        inner.push(lines[i].trim().replace(/^>[ \t]?/, ''));
        i++;
      }
      const cm = /^\[!([A-Za-z]+)\][ \t]*(.*)$/.exec(inner[0] || '');
      const type = cm && CALLOUT_TYPES[cm[1].toLowerCase()];
      if (type) {
        const title = cm[2].trim() ? renderInline(cm[2].trim()) : type.title;
        const body = renderBlocks(inner.slice(1), ctx);
        out.push(`<aside class="callout callout-${type.cls}" role="note"><p class="callout-title">${CALLOUT_ICONS[type.cls]}<span>${title}</span></p>\n${body}\n</aside>`);
      } else {
        out.push(`<blockquote>\n${renderBlocks(inner, ctx)}\n</blockquote>`);
      }
      continue;
    }

    if (isTableStart(lines, i)) {
      const table = renderTable(lines, i);
      out.push(table.html);
      i = table.next;
      continue;
    }

    if (LIST_RE.test(line)) {
      const list = renderList(lines, i, ctx);
      out.push(list.html);
      i = list.next;
      continue;
    }

    const para = [trimmed];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i]) && !isTableStart(lines, i)) {
      para.push(lines[i].replace(/^[ \t]+/, ''));
      i++;
    }
    out.push(`<p>${renderInline(para.join('\n'))}</p>`);
  }
  return out.join('\n');
}

/**
 * 把 Markdown 渲染成 HTML。返回 { html, toc, hasMath, hasCode }。
 * 顺序：围栏代码 → 行内代码 → 公式（全部换成占位符，互不干扰）→ 块级解析 → 行内解析 → 还原占位符。
 */
export function renderMarkdown(source) {
  const ctx = { store: [], toc: [], ids: new Set(), hasMath: false, hasCode: false };
  const keep = (kind, html, raw) => PH(kind, ctx.store.push({ html, raw }) - 1);

  let text = String(source).replace(/\r\n?/g, '\n').replace(/[\uE000\uE001]/g, '');

  // 1. 围栏代码块
  text = text.replace(/^([ \t]*)(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)^[ \t]*\2[`~]*[ \t]*$/gm, (all, indent, fence, info, body) => {
    if (fence[0] === '`' && info.includes('`')) return all;
    ctx.hasCode = true;
    const width = indentWidth(indent);
    const code = body.replace(/\n$/, '').split('\n').map(l => dedent(l, width)).join('\n');
    return indent + keep('B', codeBlockHtml(code, info), '');
  });

  // 2. 行内代码
  text = text.replace(/(`+)(?!`)([^\n]*?[^`\n])\1(?!`)/g, (all, ticks, body) => {
    let code = body;
    if (/^ .* $/.test(code) && code.trim()) code = code.slice(1, -1);
    return keep('C', `<code>${escapeHtml(code)}</code>`, code);
  });

  // 3. 行首 Tab 统一成空格（代码已被保护）
  text = text.replace(/^\t+/gm, tabs => '    '.repeat(tabs.length));

  // 4. 独立公式 $$...$$ 与 \[...\]
  const display = (all, tex) => {
    ctx.hasMath = true;
    return keep('D', renderTex(tex, true), tex.trim());
  };
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, display);
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, display);

  // 5. 转义的美元符号
  text = text.replace(/\\\$/g, () => keep('L', '$', '$'));

  // 6. 行内公式 \(...\) 与 $...$
  const inline = (all, tex) => {
    ctx.hasMath = true;
    return keep('M', renderTex(tex, false), tex.trim());
  };
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, inline);
  text = text.replace(/\$(?!\s)((?:\\.|[^$\n])+?)(?<!\s)\$/g, inline);

  // 7. 块级 + 行内渲染，最后还原占位符（用函数替换，避免 $ 被当作替换模式）
  const body = renderBlocks(text.split('\n'), ctx);
  const html = body.replace(PH_RE, (all, kind, n) => ctx.store[Number(n)]?.html ?? '');
  return { html, toc: ctx.toc, hasMath: ctx.hasMath, hasCode: ctx.hasCode };
}

/** 供搜索索引和阅读时间估算用的纯文本（去掉代码块、公式标记与 Markdown 符号）。 */
export function markdownToPlain(source) {
  return String(source)
    .replace(/\r\n?/g, '\n')
    .replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\1[`~]*[ \t]*$/gm, ' ')
    .replace(/\$\$[\s\S]+?\$\$/g, ' ')
    .replace(/\\\[[\s\S]+?\\\]/g, ' ')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*>[ \t]?\[![A-Za-z]+\][^\n]*$/gm, ' ')
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+[.)])[ \t]+/gm, '')
    .replace(/^[ \t]*\|?[ \t:|-]+\|?[ \t]*$/gm, ' ')
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/[*_~|>#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 字数：中文按字计，英文按词计。 */
function countWords(plain) {
  const cjk = (plain.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const words = (plain.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ').match(/[A-Za-z0-9]+/g) || []).length;
  const total = cjk + words;
  return String(total >= 1000 ? Math.round(total / 100) * 100 : total);
}

/** 「顺着读」：共享标签越多越靠前，同分类加一分，最多 3 篇。 */
function relatedNotes(note, notes) {
  const tags = new Set(note.tags);
  return notes
    .filter(n => n !== note)
    .map(n => ({ n, score: n.tags.filter(t => tags.has(t)).length * 2 + (n.category === note.category ? 1 : 0) }))
    .filter(r => r.score > 0)
    .sort((a, b) => b.score - a.score || lastTouched(b.n).localeCompare(lastTouched(a.n)))
    .slice(0, 3)
    .map(r => r.n);
}

function readingMinutes(plain, codeBlocks) {
  const cjk = (plain.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const words = (plain.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ').match(/[A-Za-z0-9]+/g) || []).length;
  return Math.max(1, Math.round(cjk / 400 + words / 220 + codeBlocks * 0.4));
}

/* ================================================================
 * 5. 读取笔记与 PDF
 * ================================================================ */

function normalizeNote(data, body, file, categoryIds) {
  const fm = /^(\d{4}-\d{2}-\d{2})-(.+)\.md$/.exec(file);
  const slug = String(data.slug || (fm ? fm[2] : file.replace(/\.md$/, ''))).trim();
  if (!SLUG_RE.test(slug)) throw new Error(`${file}: slug「${slug}」只能包含小写字母、数字和连字符`);
  const date = String(data.date || (fm ? fm[1] : '')).trim();
  if (!DATE_RE.test(date)) throw new Error(`${file}: date 需要是 YYYY-MM-DD 格式`);
  const updated = data.updated ? String(data.updated).trim() : '';
  if (updated && !DATE_RE.test(updated)) throw new Error(`${file}: updated 需要是 YYYY-MM-DD 格式`);
  const category = String(data.category || '').trim();
  if (!categoryIds.has(category)) throw new Error(`${file}: 未知分类「${category}」，可选：${[...categoryIds].join(' / ')}`);
  const pdf = data.pdf ? path.basename(String(data.pdf).trim()) : '';
  if (pdf && (!/\.pdf$/i.test(pdf) || pdf.startsWith('.'))) throw new Error(`${file}: pdf 字段需要是 content/pdfs/ 里的 .pdf 文件名`);
  return {
    file,
    slug,
    title: String(data.title || slug).trim(),
    date,
    updated,
    category,
    tags: toList(data.tags),
    summary: typeof data.summary === 'string' ? data.summary.trim() : '',
    pinned: toBool(data.pinned),
    draft: toBool(data.draft),
    pdf,
    body,
    auto: false,
  };
}

export function loadNotes(contentDir, categoryIds) {
  const notesDir = path.join(contentDir, 'notes');
  const files = fs.existsSync(notesDir)
    ? fs.readdirSync(notesDir).filter(f => f.endsWith('.md') && !f.startsWith('.') && !f.startsWith('_')).sort()
    : [];
  const notes = [];
  const drafts = [];
  for (const file of files) {
    const full = path.join(notesDir, file);
    if (!fs.statSync(full).isFile()) continue;
    const { data, body } = parseFrontmatter(fs.readFileSync(full, 'utf8'));
    const note = normalizeNote(data, body, file, categoryIds);
    if (note.draft) drafts.push(note);
    else notes.push(note);
  }
  const seen = new Set();
  for (const note of notes) {
    if (seen.has(note.slug)) throw new Error(`重复的 slug：${note.slug}`);
    seen.add(note.slug);
  }
  return { notes, drafts };
}

export function listPdfs(contentDir) {
  const dir = path.join(contentDir, 'pdfs');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(name => /\.pdf$/i.test(name) && !name.startsWith('.') && fs.statSync(path.join(dir, name)).isFile())
    .sort();
}

function pdfSlug(name, taken) {
  const base = name.replace(/\.pdf$/i, '');
  let slug = base.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!slug) slug = 'pdf-' + crypto.createHash('sha1').update(name).digest('hex').slice(0, 8);
  if (taken.has(slug)) slug += '-pdf';
  let unique = slug;
  for (let n = 2; taken.has(unique); n++) unique = `${slug}-${n}`;
  taken.add(unique);
  return unique;
}

/**
 * 找出 content/pdfs/ 里没有被任何已发布笔记引用的 PDF，为它们合成一篇 study 笔记。
 * @param {string[]} pdfNames  PDF 文件名
 * @param {object[]} notes     已发布笔记
 * @param {{ dates?: Record<string,string> }} [opts]  文件名 → YYYY-MM-DD（通常取文件修改日期）
 */
export function discoverOrphanPdfs(pdfNames, notes, { dates = {} } = {}) {
  const referenced = new Set(notes.map(n => n.pdf).filter(Boolean));
  const taken = new Set(notes.map(n => n.slug));
  const orphans = [];
  for (const name of [...pdfNames].sort()) {
    if (referenced.has(name)) continue;
    const title = name.replace(/\.pdf$/i, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim() || name;
    const date = DATE_RE.test(dates[name] || '') ? dates[name] : '1970-01-01';
    orphans.push({
      file: null,
      slug: pdfSlug(name, taken),
      title,
      date,
      updated: '',
      category: 'study',
      tags: ['PDF 讲义'],
      summary: `PDF 讲义「${title}」，可以直接在网页里翻阅，也可以下载原件。`,
      pinned: false,
      draft: false,
      pdf: name,
      body: '这份 PDF 是直接放进笔记本的讲义，暂时还没有配套的文字导读。可以在下方直接翻阅，或者下载原件慢慢看。\n',
      auto: true,
    });
  }
  return orphans;
}

/* ================================================================
 * 6. 页面模板
 * ================================================================ */

const STROKE = 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';
const icon = (inner, cls = 'icon') => `<svg class="${cls}" viewBox="0 0 20 20" aria-hidden="true">${inner}</svg>`;

/** 站点标志：一本扎着松紧带、夹着书签丝带的 J 号本子（与 favicon.svg 同款）。 */
const BRAND_SVG = '<svg class="brand-mark" viewBox="0 0 64 64" aria-hidden="true">'
  + '<rect x="9" y="5" width="46" height="54" rx="7" fill="#1F5A57"/>'
  + '<rect x="13.5" y="5" width="4" height="54" fill="#174542"/>'
  + '<path d="M37 17v19a7.5 7.5 0 0 1-15 0" fill="none" stroke="#FBF6EA" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>'
  + '<path d="M46.5 5v54" stroke="#E2B45A" stroke-width="3"/>'
  + '<path d="M27 57v6l3.5-2.4L34 63v-6z" fill="#E98B72"/></svg>';

const ICONS = {
  search: icon(`<circle cx="8.8" cy="8.8" r="5.6" ${STROKE}/><path d="m13 13 4 4" ${STROKE}/>`),
  dice: icon(`<rect x="3.2" y="3.2" width="13.6" height="13.6" rx="3.2" ${STROKE}/><circle cx="7" cy="7" r="1.25" fill="currentColor"/><circle cx="10" cy="10" r="1.25" fill="currentColor"/><circle cx="13" cy="13" r="1.25" fill="currentColor"/>`),
  lamp: icon(`<path d="M3.5 17.5h8M7.5 17.5 6 11.2l4.6-4.4" ${STROKE}/><path d="M9.6 4.2 16.8 7l-3.9 4.6z" ${STROKE}/><path class="lamp-rays" d="M14.6 13.4l1.1 1.8M17 11.7l1.8.7" ${STROKE}/>`, 'icon icon-lamp'),
  up: icon(`<path d="M10 16V4.5M5 9.5l5-5 5 5" ${STROKE}/>`),
  brand: BRAND_SVG,
};

/** 七色马卡龙色板（取自「我的小屋」光庭地毯）：0 珊瑚 1 琥珀 2 柠檬 3 薄荷 4 青绿 5 天蓝 6 薰衣草 */
const CAT_HUES = [5, 0, 3, 1, 6, 4, 2];
const GROUP_HUES = [5, 1, 3, 6, 0, 4, 2];
const GAME_HUES = [4, 3, 0, 5, 6, 1, 2];
const hueAt = (list, n) => list[n % list.length];

const NAV = [
  ['home', '/', '首页', 4],
  ['notes', '/notes', '笔记', 1],
  ['toolbox', '/toolbox', '工具箱', 5],
  ['games', '/games', '小游戏', 0],
  ['about', '/about', '关于', 6],
];

/** 在首帧之前套用主题与阅读偏好，避免闪烁。 */
const BOOT = "(function(){var d=document.documentElement;d.className+=' js';try{var t=localStorage.getItem('nbj-theme');if(t!=='light'&&t!=='dark'){t=window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';}d.dataset.theme=t;var p=JSON.parse(localStorage.getItem('nbj-reader')||'{}')||{};['paper','font','size','leading'].forEach(function(k){var v=p[k];if(typeof v==='string'&&/^[a-z]{1,8}$/.test(v))d.dataset[k]=v;});}catch(e){}})();";

const READER_PREFS = [
  ['paper', '纸张', [['dots', '点阵'], ['grid', '方格'], ['lines', '横线'], ['plain', '白纸']]],
  ['font', '正文字体', [['sans', '黑体'], ['serif', '宋体'], ['kai', '楷体']]],
  ['size', '字号', [['s', '小'], ['m', '中'], ['l', '大'], ['xl', '特大']]],
  ['leading', '行距', [['tight', '紧凑'], ['normal', '适中'], ['loose', '宽松']]],
];

function readerPanelHtml() {
  const rows = READER_PREFS.map(([key, label, options]) => {
    const buttons = options.map(([value, text]) => {
      const swatch = key === 'paper' ? `<span class="swatch swatch-${value}" aria-hidden="true"></span>` : '';
      return `<button type="button" class="seg-btn seg-${key}-${value}" data-pref="${key}" data-value="${value}" aria-pressed="false">${swatch}${escapeHtml(text)}</button>`;
    }).join('');
    return `  <div class="pref-row"><span class="pref-label" id="pref-${key}">${escapeHtml(label)}</span><div class="seg" role="group" aria-labelledby="pref-${key}">${buttons}</div></div>`;
  }).join('\n');
  return `<div class="reader-panel" id="reader-panel" role="dialog" aria-labelledby="reader-title" hidden>
  <div class="panel-head"><p class="panel-title" id="reader-title">纸张与字体</p><button type="button" class="panel-close" data-reader-close aria-label="关闭设置">×</button></div>
${rows}
  <div class="panel-foot"><button type="button" class="link-btn" data-pref-reset>恢复默认</button><span>只保存在这台设备上</span></div>
</div>`;
}

const KEYS_HELP = [
  ['<kbd>/</kbd> 或 <kbd>⌘</kbd><kbd>K</kbd>', '搜索全部笔记'],
  ['<kbd>R</kbd>', '随便翻一篇'],
  ['<kbd>T</kbd>', '开关夜读台灯'],
  ['<kbd>A</kbd>', '纸张与字体设置'],
  ['<kbd>[</kbd> <kbd>]</kbd>', '在笔记里：上一篇 / 下一篇'],
  ['<kbd>Esc</kbd>', '关闭弹窗'],
  ['<kbd>?</kbd>', '打开这张小卡片'],
];

function layout(site, { title, description, active, body, hasMath = false, footerYear, bodyAttrs = '' }) {
  const nav = NAV.map(([id, href, label, hue]) => `<a class="tab hue-${hue}" href="${href}"${id === active ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const keys = KEYS_HELP.map(([k, d]) => `<div><dt>${k}</dt><dd>${d}</dd></div>`).join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<meta name="author" content="${escapeHtml(site.author)}">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#E7DFCE" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#14120F" media="(prefers-color-scheme: dark)">
<script>${BOOT}</script>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/rss+xml" title="${escapeHtml(site.title)}" href="/feed.xml">
${hasMath ? '<link rel="stylesheet" href="/site/vendor/katex/katex.min.css">\n' : ''}<link rel="stylesheet" href="/site/style.css">
<script src="/site/app.js" defer></script>
</head>
<body class="page-${escapeHtml(active)}"${bodyAttrs}>
<a class="skip-link" href="#main">跳到正文</a>
<header class="site-header">
  <div class="header-row">
    <a class="brand" href="/" aria-label="${escapeHtml(site.title)} 首页">${ICONS.brand}<span class="brand-text"><span class="brand-name">${escapeHtml(site.title)}</span><span class="brand-cn">${escapeHtml(site.cnSubtitle)}</span></span></a>
    <div class="header-tools">
      <button type="button" class="tool-btn search-trigger js-only" data-search-open aria-haspopup="dialog" aria-label="搜索笔记">${ICONS.search}<span class="label">搜索笔记</span><kbd>/</kbd></button>
      <button type="button" class="tool-btn icon-btn js-only" data-random-note aria-label="随便翻一篇笔记" title="随便翻一篇（R）">${ICONS.dice}</button>
      <button type="button" class="tool-btn icon-btn js-only" data-reader-toggle aria-controls="reader-panel" aria-expanded="false" aria-label="纸张与字体设置" title="纸张与字体（A）"><span class="aa" aria-hidden="true">Aa</span></button>
      <button type="button" class="tool-btn icon-btn theme-toggle js-only" data-theme-toggle aria-label="切换夜读模式" title="开关台灯（T）">${ICONS.lamp}</button>
    </div>
  </div>
  <nav class="tabs" aria-label="主导航">${nav}</nav>
</header>
${readerPanelHtml()}
<div class="sheet">
${body}
</div>
<footer class="site-footer">
  <div class="footer-inner">
    <p class="footer-sign"><span class="hand">合上本子之前——</span>谢谢你翻到这里。</p>
    ${site.motto && site.motto.en ? `<p class="footer-motto" lang="en">${escapeHtml(site.motto.en)}.</p>` : ''}
    <nav class="footer-links" aria-label="页脚链接"><a href="/notes">全部笔记</a><a href="/feed.xml">RSS 订阅</a><a href="/house">我的小屋</a><a href="/about">联系方式</a><button type="button" class="link-btn js-only" data-keys-open>快捷键 <kbd>?</kbd></button></nav>
    <p class="footer-copy">© ${escapeHtml(footerYear)} ${escapeHtml(site.author)} · ${escapeHtml(site.title)}（${escapeHtml(site.cnSubtitle)}）· 全站零外部请求，系统字体直出</p>
  </div>
</footer>
<button type="button" class="to-top js-only" data-to-top aria-label="回到顶部" title="回到顶部">${ICONS.up}</button>
<p class="toast" data-toast role="status" aria-live="polite"></p>
<dialog id="search-dialog" class="search-dialog" aria-label="搜索笔记">
  <div class="search-box">
    ${ICONS.search}
    <label class="visually-hidden" for="search-input">搜索笔记</label>
    <input id="search-input" type="search" placeholder="搜索标题、标签、正文…" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="search-results" aria-autocomplete="list">
    <button type="button" class="search-close" data-search-close aria-label="关闭搜索"><kbd>Esc</kbd></button>
  </div>
  <ul id="search-results" class="search-results" role="listbox" aria-label="搜索结果"></ul>
  <p class="search-hint"><kbd>↑</kbd> <kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 打开 · <kbd>Esc</kbd> 关闭 · 没有想找的？按 <kbd>R</kbd> 随便翻一篇</p>
</dialog>
<dialog id="keys-dialog" class="keys-dialog" aria-labelledby="keys-title">
  <div class="dialog-head"><h2 id="keys-title">键盘快捷键</h2><button type="button" class="dialog-close" data-dialog-close aria-label="关闭">×</button></div>
  <dl class="keys-list">${keys}</dl>
</dialog>
<dialog id="lightbox" class="lightbox" aria-label="查看图片">
  <figure><img data-lightbox-img alt=""><figcaption><span data-lightbox-caption></span><button type="button" class="dialog-close" data-dialog-close aria-label="关闭图片">×</button></figcaption></figure>
</dialog>
</body>
</html>
`;
}

function noteUrl(note) {
  return `/notes/${note.slug}`;
}

function pdfUrl(name) {
  return `/files/${encodeURIComponent(name)}`;
}

function lastTouched(note) {
  return note.updated && note.updated > note.date ? note.updated : note.date;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function dateParts(date) {
  const [y, m, d] = String(date).split('-').map(Number);
  const week = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] || '';
  return { y, m, d, week };
}

function noteFlags(note) {
  const flags = [];
  if (note.pinned) flags.push('<span class="flag flag-pin">置顶</span>');
  if (note.pdf) flags.push('<span class="flag flag-pdf">PDF 讲义</span>');
  if (note.rendered.hasMath) flags.push('<span class="flag flag-math" title="含数学公式">∑ 公式</span>');
  if (note.rendered.hasCode) flags.push('<span class="flag flag-code" title="含代码块">&lt;/&gt; 代码</span>');
  return flags.join('');
}

/** 一张「日记条目」卡片：左边是日期戳，右边是标题、摘要与小标记；阅读进度由前端补上。 */
function entryCard(note, catMap, { headingTag = 'h3' } = {}) {
  const cat = catMap.get(note.category);
  const touched = lastTouched(note);
  const p = dateParts(touched);
  const text = [note.title, note.summary, note.tags.join(' '), cat.name].join(' ').toLowerCase();
  const tags = note.tags.slice(0, 4).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('');
  const revised = note.updated && note.updated > note.date ? '<span class="revised">修订过</span>' : '';
  return `<li class="entry hue-${cat.hue}${note.pinned ? ' is-pinned' : ''}" data-note-card data-slug="${escapeHtml(note.slug)}" data-category="${escapeHtml(note.category)}" data-tags="${escapeHtml(note.tags.join('|'))}" data-text="${escapeHtml(text)}">
  <div class="entry-date" aria-hidden="true"><span class="d">${p.d}</span><span class="m">${p.m} 月</span><span class="w">${p.week}</span></div>
  <div class="entry-body">
    <p class="entry-kicker"><span class="cat-label">${escapeHtml(cat.name)}</span><time class="visually-hidden" datetime="${escapeHtml(touched)}">${escapeHtml(touched)}</time>${revised}</p>
    <${headingTag} class="entry-title"><a href="${noteUrl(note)}">${escapeHtml(note.title)}</a></${headingTag}>
    <p class="entry-summary">${escapeHtml(note.summary)}</p>
    <p class="entry-meta"><span class="mins">约 ${note.minutes} 分钟</span>${noteFlags(note)}${tags ? `<span class="tags">${tags}</span>` : ''}</p>
  </div>
  <span class="entry-stamp" aria-hidden="true"></span>
  <span class="entry-progress" aria-hidden="true"><i></i></span>
</li>`;
}

function tocHtml(toc) {
  const tree = [];
  for (const h of toc) {
    const parent = tree[tree.length - 1];
    if (h.level === 3 && parent && parent.level === 2) parent.children.push(h);
    else tree.push({ ...h, children: [] });
  }
  const link = h => `<a href="#${escapeHtml(h.id)}">${escapeHtml(h.text)}</a>`;
  return '<ol>' + tree.map(h => `<li>${link(h)}${h.children.length ? '<ol>' + h.children.map(c => `<li>${link(c)}</li>`).join('') + '</ol>' : ''}</li>`).join('') + '</ol>';
}

function pdfReaderHtml(note, sizeLabel) {
  const href = pdfUrl(note.pdf);
  return `<section class="pdf-reader" id="pdf-reader" aria-label="PDF 阅读器">
  <div class="pdf-bar">
    <div class="pdf-file"><span class="pdf-icon" aria-hidden="true">PDF</span><span><span class="pdf-name">${escapeHtml(note.pdf)}</span><span class="pdf-size">${escapeHtml(sizeLabel)} · PDF 讲义</span></span></div>
    <div class="pdf-actions">
      <a class="btn btn-line btn-sm" href="${href}" target="_blank" rel="noopener">在新标签页全屏阅读 ↗</a>
      <a class="btn btn-brass btn-sm" href="${href}" download="${escapeHtml(note.pdf)}">下载 PDF 原件 ↓</a>
    </div>
  </div>
  <iframe class="pdf-frame" src="${href}#view=FitH" title="PDF 讲义：${escapeHtml(note.title)}" loading="lazy"></iframe>
  <p class="pdf-fallback">如果在手机或 iPad 上只显示了第一页、或者没有显示内容，请点上方「在新标签页全屏阅读」，或直接下载原件用系统自带的阅读器打开。</p>
</section>`;
}

function renderNotePage(site, note, ctx) {
  const { catMap, prev, next, footerYear, pdfSizes } = ctx;
  const cat = catMap.get(note.category);
  const r = note.rendered;
  const badges = [`<a class="badge badge-cat" href="/notes?category=${escapeHtml(note.category)}">${escapeHtml(cat.name)}</a>`];
  if (note.pinned) badges.push('<span class="badge badge-pin">置顶</span>');
  if (note.updated) badges.push(`<span class="badge badge-updated">最近更新：${escapeHtml(note.updated)}</span>`);
  if (note.pdf) badges.push('<span class="badge badge-pdf">附 PDF</span>');
  if (r.hasMath) badges.push('<span class="badge badge-math">∑ 含公式</span>');
  const tags = note.tags.map(t => `<a class="tag" href="/notes?tag=${encodeURIComponent(t)}">${escapeHtml(t)}</a>`).join('');
  const hasToc = r.toc.length > 0;
  const toc = hasToc ? tocHtml(r.toc) : '';
  const navLinks = [
    prev ? `<a class="prev" href="${noteUrl(prev)}" data-nav-prev><span class="dir">← 上一篇 · 更早写的</span><span class="t">${escapeHtml(prev.title)}</span></a>` : '',
    next ? `<a class="next" href="${noteUrl(next)}" data-nav-next><span class="dir">下一篇 · 更新写的 →</span><span class="t">${escapeHtml(next.title)}</span></a>` : '',
  ].join('');
  const related = (note.related || []).map(n => {
    const c = catMap.get(n.category);
    return `<li class="hue-${c.hue}"><a href="${noteUrl(n)}"><span class="cat-label">${escapeHtml(c.name)}</span><span class="t">${escapeHtml(n.title)}</span></a></li>`;
  }).join('');
  const revised = note.updated && note.updated !== note.date ? `，最后修改于 ${escapeHtml(note.updated)}` : '';
  const body = `<main id="main" class="note-main hue-${cat.hue}">
<div class="read-progress" aria-hidden="true"><span data-read-bar></span></div>
<div class="note-layout${hasToc ? '' : ' no-toc'}">
  <article class="note">
    <nav class="crumbs" aria-label="位置"><a href="/notes">笔记</a><span class="sep" aria-hidden="true">/</span><a href="/notes?category=${escapeHtml(note.category)}">${escapeHtml(cat.name)}</a></nav>
    <header class="note-header">
      <div class="note-badges">${badges.join('')}</div>
      <h1>${escapeHtml(note.title)}</h1>
      ${note.summary ? `<p class="note-summary"><span class="hand-label">导读</span>${escapeHtml(note.summary)}</p>` : ''}
      <div class="note-meta"><time datetime="${escapeHtml(note.date)}">落笔于 ${escapeHtml(note.date)}</time><span>约 ${note.words} 字</span><span>读完约 ${note.minutes} 分钟</span></div>
      ${tags ? `<div class="note-tags">${tags}</div>` : ''}
      ${note.pdf ? '<a class="pill-jump" href="#pdf-reader">跳到 PDF 阅读器 ↓</a>' : ''}
    </header>
    ${hasToc ? `<details class="toc-mobile"><summary>本页目录</summary><nav aria-label="文章目录">${toc}</nav></details>` : ''}
    <div class="prose">
${r.html}
    </div>
    ${note.pdf ? pdfReaderHtml(note, pdfSizes.get(note.pdf) || '') : ''}
    <footer class="note-footer">
      <p class="the-end" aria-hidden="true">— 完 —</p>
      <p class="note-colophon">写于 ${escapeHtml(note.date)}${revised}。如果发现写错的地方，或者照着做遇到了不一样的问题，欢迎<a href="/about">写信告诉我</a>。</p>
      ${related ? `<section class="related" aria-labelledby="related-title"><h2 id="related-title" class="related-title">顺着读下去</h2><ul class="related-list">${related}</ul></section>` : ''}
      ${navLinks ? `<nav class="note-nav" aria-label="相邻笔记">${navLinks}</nav>` : ''}
    </footer>
  </article>
  ${hasToc ? `<aside class="toc-side"><nav class="toc" aria-label="文章目录"><p class="toc-title"><span>本页目录</span><span class="toc-pct" data-read-pct>0%</span></p><div class="toc-meter" aria-hidden="true"><span data-read-meter></span></div>${toc}</nav></aside>` : ''}
</div>
</main>`;
  return layout(site, {
    title: `${note.title} · ${site.title}`,
    description: note.summary || note.title,
    active: 'notes',
    body,
    hasMath: r.hasMath,
    footerYear,
    bodyAttrs: ` data-slug="${escapeHtml(note.slug)}"`,
  });
}

/* ---------- 小游戏插画（全部内联 SVG，原创简笔画） ---------- */

function gridLines(w, h, step) {
  let d = '';
  for (let x = step; x < w; x += step) d += `M${x} 0V${h}`;
  for (let y = step; y < h; y += step) d += `M0 ${y}H${w}`;
  return d;
}

const GAME_ART = {
  'my-little-house': () => '<img class="art-photo" src="/site/assets/hall.jpg" width="1280" height="850" loading="lazy" decoding="async" alt="「我的小屋」实机截图：阳光从彩绘玻璃天窗照进双层挑空的七色光庭">',
  'snake-ai': () => `<svg class="art" viewBox="0 0 160 90" aria-hidden="true">
<path d="${gridLines(160, 90, 10)}" fill="none" stroke="currentColor" stroke-opacity=".13"/>
<path class="art-march" d="M101 35H129" fill="none" stroke="#E2553F" stroke-width="2.4" stroke-dasharray="3 5" stroke-linecap="round"/>
<path d="M25 75H65V45H95V36" fill="none" stroke="#2E7246" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M25 75H65V45H95V36" fill="none" stroke="#86CC92" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="95" cy="34" r="6.4" fill="#2E7246"/><circle cx="92.6" cy="32.4" r="1.4" fill="#FFFCF4"/><circle cx="97.4" cy="32.4" r="1.4" fill="#FFFCF4"/>
<circle cx="135" cy="35" r="5.6" fill="#E2553F"/><path d="M135 29.6c.6-2.4 2.2-3.6 4.4-3.8" fill="none" stroke="#2E7246" stroke-width="1.6" stroke-linecap="round"/>
</svg>`,
  'mario-time-twist': () => `<svg class="art" viewBox="0 0 160 90" aria-hidden="true">
<g fill="#D89A5B" stroke="#8A5A2B" stroke-width="1">${Array.from({ length: 10 }, (_, i) => `<rect x="${i * 16}" y="76" width="16" height="14"/>`).join('')}</g>
<g fill="#F2C46A" stroke="#9A6410" stroke-width="1">${[56, 72, 88].map(x => `<rect x="${x}" y="50" width="16" height="10" rx="1.5"/>`).join('')}</g>
<g transform="translate(30 50)"><rect x="1" y="10" width="12" height="16" rx="2" fill="#2D5C8C"/><rect x="2" y="1" width="10" height="10" rx="2.5" fill="#F4D1AE"/><rect x="8" y="4.5" width="2" height="2.4" fill="#22262A"/><path d="M1 12.5H-7l3 3.4" fill="none" stroke="#E2553F" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></g>
<path d="M50 40c6-14 22-20 36-14" fill="none" stroke="currentColor" stroke-opacity=".35" stroke-width="1.6" stroke-dasharray="2 4" stroke-linecap="round"/>
<circle cx="124" cy="30" r="14" fill="#FFFCF4" stroke="#3B2618" stroke-width="2.4"/>
<path d="M124 19.5v2M124 38.5v2M113.5 30h2M132.5 30h2" stroke="#3B2618" stroke-width="1.6" stroke-linecap="round"/>
<path class="art-spin" d="M124 30V20.5" stroke="#E2553F" stroke-width="2" stroke-linecap="round"/>
<path d="M124 30h6" stroke="#3B2618" stroke-width="2.2" stroke-linecap="round"/>
<path d="M104 15a24 24 0 0 1 12-9" fill="none" stroke="#9A6410" stroke-width="1.8" stroke-linecap="round"/><path d="m114 3.6 2.4 2.6-3.2 1.6" fill="none" stroke="#9A6410" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M146 58l1.4 3.2 3.2 1.4-3.2 1.4-1.4 3.2-1.4-3.2-3.2-1.4 3.2-1.4z" fill="#F2C46A"/>
</svg>`,
  'gc-visualizer': () => `<svg class="art" viewBox="0 0 160 90" aria-hidden="true">
<g fill="none" stroke="currentColor" stroke-opacity=".55" stroke-width="1.6"><path d="M28 45 52 24M28 45l24 21M66 24h26M66 66l28-38M106 24l24 14"/></g>
<path d="M112 70h22" fill="none" stroke="currentColor" stroke-opacity=".35" stroke-width="1.6" stroke-dasharray="3 3"/>
<rect x="8" y="36" width="20" height="18" rx="4" fill="#22262A"/><path d="M14 45h8M18 41v8" stroke="#FFFCF4" stroke-width="1.8" stroke-linecap="round"/>
<g fill="#1D6A65"><circle class="art-pulse" cx="59" cy="24" r="8"/><circle class="art-pulse" cx="59" cy="66" r="8"/><circle class="art-pulse" cx="99" cy="24" r="8"/><circle class="art-pulse" cx="137" cy="42" r="8"/></g>
<g fill="none" stroke="#FFFCF4" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m55.6 24 2.4 2.4 4.4-4.6M55.6 66l2.4 2.4 4.4-4.6M95.6 24l2.4 2.4 4.4-4.6M133.6 42l2.4 2.4 4.4-4.6"/></g>
<g fill="none" stroke="#B4472F" stroke-width="1.6" stroke-dasharray="3 2.6"><circle cx="104" cy="70" r="8"/><circle cx="142" cy="70" r="8"/></g>
<path d="M100.6 66.6l6.8 6.8M107.4 66.6l-6.8 6.8M138.6 66.6l6.8 6.8M145.4 66.6l-6.8 6.8" stroke="#B4472F" stroke-width="1.6" stroke-linecap="round"/>
</svg>`,
};

function defaultArt() {
  return `<svg class="art" viewBox="0 0 160 90" aria-hidden="true"><rect x="40" y="28" width="80" height="38" rx="19" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M60 40v14M53 47h14" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="98" cy="43" r="3.2" fill="#E2553F"/><circle cx="106" cy="51" r="3.2" fill="#2D5C8C"/></svg>`;
}

function gameArt(game) {
  const art = GAME_ART[game.id];
  return art ? art() : defaultArt();
}

function gameHref(game) {
  return isSafeHref(game.primaryUrl) ? game.primaryUrl : `/games#${encodeURIComponent(game.id)}`;
}

/** 扉页题词：site.json 的 motto，最后一行用荧光笔划出来。 */
function mottoHtml(site) {
  const m = site.motto;
  const lines = m && Array.isArray(m.lines) ? m.lines.map(l => String(l)).filter(Boolean) : [];
  if (!lines.length) return '';
  const body = lines.map((line, i) => (i === lines.length - 1 ? `<mark>${escapeHtml(line)}</mark>` : escapeHtml(line))).join('<br>');
  const credit = [m.by ? `—— ${escapeHtml(m.by)}` : '', m.via ? `<span class="motto-via">摘自 ${escapeHtml(m.via)}</span>` : ''].filter(Boolean).join(' ');
  const more = isSafeHref(m.note) ? `<a class="motto-more" href="${escapeHtml(m.note)}">读我的摘记 →</a>` : '';
  return `<section class="motto" aria-labelledby="motto-title">
  <h2 class="motto-label" id="motto-title">扉页题词</h2>
  <blockquote class="motto-quote">
    <p class="motto-cn">「${body}」</p>
    ${m.en ? `<p class="motto-en" lang="en">${escapeHtml(m.en)}</p>` : ''}
  </blockquote>
  ${credit || more ? `<p class="motto-credit">${credit}${more}</p>` : ''}
</section>`;
}

function renderHome(site, notes, ctx) {
  const { catMap, counts, toolbox, games, footerYear, earliest, pdfCount } = ctx;
  const cats = [...catMap.values()];
  const contents = cats.map((c, i) => {
    const n = counts.get(c.id) || 0;
    return `<li class="hue-${c.hue}"><a href="/notes?category=${escapeHtml(c.id)}"><span class="toc-no">${String(i + 1).padStart(2, '0')}</span><span class="toc-name">${escapeHtml(c.name)}</span><span class="toc-dots" aria-hidden="true"></span><span class="toc-page">${n ? `${n} 篇` : '待落笔'}</span><span class="toc-desc">${escapeHtml(c.desc)}</span></a></li>`;
  }).join('\n');
  const toolCount = (toolbox.groups || []).reduce((sum, g) => sum + (g.items || []).length, 0);
  const gameItems = games.items || [];
  const appendix = [
    ['/toolbox', '附录 A', '工具箱', `${toolCount} 件`],
    ['/games', '附录 B', '小游戏', `${gameItems.length} 个`],
    ['/about', '附录 C', '关于与来信', '写信'],
  ].map(([href, no, name, page]) => `<li><a href="${href}"><span class="toc-no">${no}</span><span class="toc-name">${name}</span><span class="toc-dots" aria-hidden="true"></span><span class="toc-page">${page}</span></a></li>`).join('\n');
  const recent = [...notes.filter(n => n.pinned), ...notes.filter(n => !n.pinned)].slice(0, 6);
  const latest = notes.length ? lastTouched(notes[0]) : '';
  const minis = gameItems.map((g, i) => `<li><a class="mini-game hue-${hueAt(GAME_HUES, i)}" href="${escapeHtml(gameHref(g))}"><span class="mini-art">${gameArt(g)}</span><span class="mini-text"><span class="mini-title">${escapeHtml(g.title)}</span>${g.badge ? `<span class="mini-badge">${escapeHtml(g.badge)}</span>` : ''}</span></a></li>`).join('\n');
  const stats = [
    `<li><b>${notes.length}</b> 篇笔记</li>`,
    pdfCount ? `<li><b>${pdfCount}</b> 份 PDF 讲义</li>` : '',
    `<li><b>${toolCount}</b> 件常用工具</li>`,
    `<li><b>${gameItems.length}</b> 个小游戏</li>`,
  ].join('');
  const body = `<main id="main" class="home">
<section class="cover" aria-labelledby="cover-title">
  <div class="cover-main">
    <div class="label-card">
      <p class="label-no">No. J · 活页笔记</p>
      <h1 id="cover-title"><span class="cn">${escapeHtml(site.cnSubtitle)}</span><span class="en">${escapeHtml(site.title)}</span></h1>
      <dl class="label-fields">
        <div><dt>主人</dt><dd>${escapeHtml(site.author)}</dd></div>
        <div><dt>记些什么</dt><dd>${escapeHtml(site.tagline)}</dd></div>
        ${earliest ? `<div><dt>启用于</dt><dd>${escapeHtml(earliest)}</dd></div>` : ''}
        ${latest ? `<div><dt>最近落笔</dt><dd>${escapeHtml(latest)}</dd></div>` : ''}
      </dl>
    </div>
    <p class="cover-hello">${escapeHtml(site.intro)}<span class="sign">—— ${escapeHtml(site.author)}</span></p>
    <div class="cover-actions">
      <a class="btn btn-ink" href="/notes">翻开笔记 →</a>
      <button type="button" class="btn btn-paper js-only" data-random-note>${ICONS.dice}随便翻一篇</button>
      <button type="button" class="btn btn-paper js-only" data-search-open>${ICONS.search}搜索 <kbd>/</kbd></button>
    </div>
    <ul class="cover-stats" aria-label="本子里有什么">${stats}</ul>
  </div>
  <nav class="contents" aria-labelledby="contents-title">
    <h2 class="contents-title" id="contents-title">目录<span>CONTENTS</span></h2>
    <ol class="contents-list">
${contents}
    </ol>
    <ol class="contents-list appendix">
${appendix}
    </ol>
  </nav>
</section>
${mottoHtml(site)}
<section class="home-block" aria-labelledby="recent-title">
  <div class="block-head"><h2 id="recent-title">最近落笔</h2><p class="hand">新写的、刚改过的，都夹在这几页</p><a class="more" href="/notes">全部 ${notes.length} 篇 →</a></div>
  ${recent.length ? `<ol class="entry-list">
${recent.map(n => entryCard(n, catMap)).join('\n')}
  </ol>` : '<p class="blank-page">这一页还是空白的，第一篇笔记正在路上。</p>'}
</section>
${minis ? `<section class="home-block" aria-labelledby="games-title">
  <div class="block-head"><h2 id="games-title">抽屉里的小玩意</h2><p class="hand">学累了，就拉开抽屉玩一会儿</p><a class="more" href="/games">小游戏 →</a></div>
  <ul class="mini-games">
${minis}
  </ul>
</section>` : ''}
</main>`;
  return layout(site, {
    title: `${site.title} · ${site.cnSubtitle} — ${site.tagline}`,
    description: site.intro,
    active: 'home',
    body,
    footerYear,
  });
}

function renderNotesIndex(site, notes, ctx) {
  const { catMap, counts, footerYear } = ctx;
  const tagCounts = new Map();
  for (const n of notes) for (const t of n.tags) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
  const tags = [...tagCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
  const catChips = [...catMap.values()]
    .filter(c => counts.get(c.id))
    .map(c => `<button type="button" class="cat-chip hue-${c.hue}" data-filter-cat="${escapeHtml(c.id)}" data-label="${escapeHtml(c.name)}" aria-pressed="false">${escapeHtml(c.name)}<span class="count">${counts.get(c.id)}</span></button>`)
    .join('');
  const tagChips = tags.map(([t, n]) => `<button type="button" class="tag-chip" data-filter-tag="${escapeHtml(t)}" aria-pressed="false">${escapeHtml(t)}<span class="count">${n}</span></button>`).join('');
  const months = new Map();
  for (const n of notes) {
    const key = lastTouched(n).slice(0, 7);
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(n);
  }
  const monthSections = [...months].map(([key, list]) => {
    const [y, m] = key.split('-');
    return `<section class="month" data-month aria-label="${escapeHtml(`${y} 年 ${Number(m)} 月`)}">
  <h2 class="month-head"><span class="m">${Number(m)} 月</span><span class="y">${escapeHtml(y)}</span><span class="n"><span data-month-count>${list.length}</span> 篇</span></h2>
  <ol class="entry-list">
${list.map(n => entryCard(n, catMap)).join('\n')}
  </ol>
</section>`;
  }).join('\n');
  const body = `<main id="main" class="notes-index">
<header class="page-head">
  <p class="eyebrow">Notes · 全部笔记</p>
  <h1>一页一页翻</h1>
  <p class="lead">学习推导、工具配置、排坑记录和输入消化，按落笔时间从新到旧排好。可以按分类或标签筛一筛，或者按 <kbd>/</kbd> 搜全文。</p>
</header>
<div class="filter-bar" data-filter-bar hidden>
  <div class="filter-row" role="group" aria-label="按分类筛选"><button type="button" class="cat-chip cat-all" data-filter-reset aria-pressed="true">全部<span class="count">${notes.length}</span></button>${catChips}</div>
  <div class="filter-row filter-row-2">
    <label class="quick-filter">${ICONS.search}<span class="visually-hidden">在本页筛选笔记</span><input type="search" data-filter-text placeholder="在本页筛选标题、摘要、标签…" autocomplete="off"></label>
    ${tagChips ? `<div class="tag-cloud" role="group" aria-label="按标签筛选">${tagChips}</div>` : ''}
  </div>
</div>
<p class="filter-status" data-filter-status aria-live="polite">共 ${notes.length} 篇笔记</p>
${monthSections || '<p class="blank-page">这本子还是空白的，第一篇笔记正在路上。</p>'}
<div class="filter-empty" data-filter-empty hidden><p>这个筛选条件下还没有笔记。</p><button type="button" class="btn btn-paper btn-sm" data-filter-reset>清除筛选</button></div>
</main>`;
  return layout(site, {
    title: `全部笔记 · ${site.title}`,
    description: `${site.title} 的全部笔记：${site.categories.map(c => c.name).join('、')}`,
    active: 'notes',
    body,
    footerYear,
  });
}

function isSafeHref(url) {
  return typeof url === 'string' && /^(?:https?:\/\/|\/(?!\/))/i.test(url);
}

function renderToolbox(site, toolbox, ctx) {
  const groupList = toolbox.groups || [];
  const jump = groupList.map((g, i) => `<a class="hue-${hueAt(GROUP_HUES, i)}" href="#${escapeHtml(g.id)}"><span class="no">${String(i + 1).padStart(2, '0')}</span>${escapeHtml(g.title)}<span class="count">${(g.items || []).length}</span></a>`).join('');
  const groups = groupList.map((group, gi) => {
    const items = (group.items || []).map(item => {
      const links = [];
      if (isSafeHref(item.url)) links.push(`<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">官网 ↗</a>`);
      if (isSafeHref(item.guide)) links.push(`<a href="${escapeHtml(item.guide)}">我的配置笔记 →</a>`);
      const text = [item.name, item.tag, item.summary, group.title].filter(Boolean).join(' ').toLowerCase();
      return `<article class="tool-card" data-tool-card data-text="${escapeHtml(text)}">
  <span class="tool-hole" aria-hidden="true"></span>
  ${item.tag ? `<p class="tool-tag">${escapeHtml(item.tag)}</p>` : ''}
  <h3>${escapeHtml(item.name)}</h3>
  <p class="tool-summary">${escapeHtml(item.summary)}</p>
  ${links.length ? `<div class="tool-links">${links.join('')}</div>` : ''}
</article>`;
    }).join('\n');
    return `<section class="tool-group hue-${hueAt(GROUP_HUES, gi)}" id="${escapeHtml(group.id)}" aria-labelledby="group-${escapeHtml(group.id)}" data-tool-group>
  <div class="group-head"><span class="group-no" aria-hidden="true">${String(gi + 1).padStart(2, '0')}</span><div><h2 id="group-${escapeHtml(group.id)}">${escapeHtml(group.title)}</h2><p class="group-desc">${escapeHtml(group.desc || '')}</p></div></div>
  <div class="tool-grid">
${items}
  </div>
</section>`;
  }).join('\n');
  const body = `<main id="main" class="toolbox">
<header class="page-head">
  <p class="eyebrow">Toolbox · 工具箱</p>
  <h1>挂在墙上的工具</h1>
  <p class="lead">${escapeHtml(toolbox.intro || '')}</p>
</header>
<div class="toolbox-bar">
  ${jump ? `<nav class="group-jump" aria-label="工具分组">${jump}</nav>` : ''}
  <label class="quick-filter js-only">${ICONS.search}<span class="visually-hidden">筛选工具</span><input type="search" data-tool-filter placeholder="找一个工具…" autocomplete="off"></label>
</div>
${groups}
<div class="filter-empty" data-tool-empty hidden><p>墙上暂时没有挂这个工具。</p></div>
</main>`;
  return layout(site, {
    title: `工具箱 · ${site.title}`,
    description: toolbox.intro || '日常在用的工具与信息源',
    active: 'toolbox',
    body,
    footerYear: ctx.footerYear,
  });
}

function renderGames(site, games, ctx) {
  const cards = (games.items || []).map((game, n) => {
    const featured = n === 0;
    const tech = (game.tech || []).map(t => `<li>${escapeHtml(t)}</li>`).join('');
    const actions = [];
    if (isSafeHref(game.primaryUrl)) actions.push(`<a class="btn btn-ink" href="${escapeHtml(game.primaryUrl)}">${escapeHtml(game.primaryLabel || '打开 →')}</a>`);
    if (isSafeHref(game.secondaryUrl)) actions.push(`<a class="btn btn-paper" href="${escapeHtml(game.secondaryUrl)}">${escapeHtml(game.secondaryLabel || '了解更多')}</a>`);
    const health = game.id === 'my-little-house' ? '<span class="health" data-health role="status">正在检测联机服务…</span>' : '';
    const art = isSafeHref(game.primaryUrl)
      ? `<a class="game-art" href="${escapeHtml(game.primaryUrl)}" tabindex="-1" aria-hidden="true">${gameArt(game)}</a>`
      : `<div class="game-art">${gameArt(game)}</div>`;
    return `<article class="game-card hue-${hueAt(GAME_HUES, n)}${featured ? ' featured' : ''}" id="${escapeHtml(game.id)}">
  ${art}
  <div class="game-body">
    ${game.badge ? `<p class="game-badge">${escapeHtml(game.badge)}</p>` : ''}
    <div class="game-top"><h2>${escapeHtml(game.title)}</h2>${health}</div>
    <p class="game-summary">${escapeHtml(game.summary)}</p>
    ${tech ? `<ul class="tech-list" aria-label="技术要点">${tech}</ul>` : ''}
    <div class="game-actions">${actions.join('')}</div>
  </div>
</article>`;
  }).join('\n');
  const body = `<main id="main" class="games">
<header class="page-head">
  <p class="eyebrow">Games · 小游戏</p>
  <h1>抽屉里的小游戏</h1>
  <p class="lead">${escapeHtml(games.intro || '')}</p>
</header>
<div class="game-shelf">
${cards}
</div>
<p class="shelf-note"><span class="hand">抽屉还没塞满，以后有新点子会陆续放进来。</span></p>
</main>`;
  return layout(site, {
    title: `小游戏 · ${site.title}`,
    description: games.intro || '浏览器里直接玩的小游戏',
    active: 'games',
    body,
    footerYear: ctx.footerYear,
  });
}

function renderAbout(site, ctx) {
  const focus = (site.aboutFocus || []).map((f, i) => `<li class="hue-${hueAt(CAT_HUES, i)}">${escapeHtml(f)}</li>`).join('');
  const emails = (site.emails || []).map(e => `<div class="contact-card envelope" data-email-user="${escapeHtml(e.user)}" data-email-domain="${escapeHtml(e.domain)}">
  <span class="stamp" aria-hidden="true"><span>J</span></span>
  <div class="contact-top"><h3>${escapeHtml(e.label)}</h3>${e.badge ? `<span class="badge">${escapeHtml(e.badge)}</span>` : ''}</div>
  <span class="email-addr" data-email-out>邮箱地址加载中…</span>
  <noscript><p class="muted">邮箱地址需要开启 JavaScript 才会显示，这是为了避免被自动程序抓取。</p></noscript>
  <div class="email-actions"><button type="button" class="btn btn-ink btn-sm" data-email-copy disabled>复制邮箱</button><button type="button" class="btn btn-paper btn-sm" data-email-write disabled>写邮件</button></div>
</div>`).join('\n');
  const socials = (site.socials || []).map(s => {
    const active = s.active && isSafeHref(s.url);
    return `<div class="contact-card${active ? '' : ' inactive'}">
  <div class="contact-top"><h3>${escapeHtml(s.label)}</h3><span class="badge">${escapeHtml(s.handle)}</span></div>
  <p class="muted">${escapeHtml(s.note || '')}</p>
  ${active ? `<div class="email-actions"><a class="btn btn-paper btn-sm" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer me">访问 ${escapeHtml(s.label)} 主页 ↗</a></div>` : ''}
</div>`;
  }).join('\n');
  const body = `<main id="main" class="about">
<header class="page-head">
  <p class="eyebrow">About · 关于</p>
  <h1>关于 ${escapeHtml(site.author)} 与这本笔记本</h1>
  <p class="lead">${escapeHtml(site.aboutLead)}</p>
</header>
<div class="about-grid">
  <div class="about-text">
    <p class="about-intro">${escapeHtml(site.intro)}</p>
    <h2>这本子里主要记这些</h2>
    <ol class="focus-list">${focus}</ol>
    <h2>它是怎么做出来的</h2>
    <dl class="colophon">
      <div><dt>写作</dt><dd>VS Code 写 Markdown 与 LaTeX，iPad Notability 手写推导后导出 PDF</dd></div>
      <div><dt>生成</dt><dd>一个不依赖第三方包的 Node 小脚本，把笔记和讲义静态生成成网页</dd></div>
      <div><dt>公式</dt><dd>KaTeX 在构建时就排好版，打开页面不再运行任何公式脚本</dd></div>
      <div><dt>字体</dt><dd>只用系统自带的苹方、宋体、楷体与等宽字体，不下载网络字体</dd></div>
      <div><dt>外部请求</dt><dd>0 个：样式、脚本、图标全部来自本站，国内外打开一样快</dd></div>
    </dl>
    <h2>翻阅小贴士</h2>
    <ul class="tips">
      <li>右上角的 <span class="aa-inline">Aa</span> 可以换纸张（点阵 / 方格 / 横线 / 白纸）、正文字体、字号和行距。</li>
      <li>笔记会记住你读到哪里，下次打开时可以一键接着读；读完的笔记在目录里会盖上「读完」小章。</li>
      <li>独立公式右上角可以直接「复制 LaTeX」，代码块可以一键复制。</li>
      <li>按 <kbd>?</kbd> 查看全部键盘快捷键，按 <kbd>R</kbd> 随便翻一篇。</li>
    </ul>
    <p>如果笔记里有写错的地方，或者你照着做遇到了不一样的问题，非常欢迎写邮件告诉我。</p>
  </div>
  <aside class="contact-stack" aria-labelledby="contact-title">
    <h2 id="contact-title" class="stack-title">写信给我<span class="hand">回信可能慢一点，但一定会看</span></h2>
${emails}
${socials}
    <div class="contact-card">
      <div class="contact-top"><h3>RSS 订阅</h3><span class="badge">feed.xml</span></div>
      <p class="muted">用任意 RSS 阅读器订阅，有新笔记时会收到更新。</p>
      <div class="email-actions"><a class="btn btn-paper btn-sm" href="/feed.xml">打开订阅地址</a></div>
    </div>
  </aside>
</div>
</main>`;
  return layout(site, {
    title: `关于 · ${site.title}`,
    description: site.aboutLead,
    active: 'about',
    body,
    footerYear: ctx.footerYear,
  });
}

function renderFeed(site, notes, siteUrl) {
  const base = siteUrl.replace(/\/+$/, '');
  const latest = notes.reduce((max, n) => (lastTouched(n) > max ? lastTouched(n) : max), '1970-01-01');
  const items = notes.slice(0, 30).map(n => `    <item>
      <title>${escapeXml(n.title)}</title>
      <link>${escapeXml(base + noteUrl(n))}</link>
      <guid isPermaLink="false">notebook-j:${escapeXml(n.slug)}</guid>
      <pubDate>${rfc822(n.date)}</pubDate>
      <category>${escapeXml(n.categoryName)}</category>
      <description>${escapeXml(n.summary)}</description>
    </item>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${escapeXml(site.title)} · ${escapeXml(site.cnSubtitle)}</title>
    <link>${escapeXml(base + '/')}</link>
    <description>${escapeXml(site.tagline)}</description>
    <language>zh-CN</language>
    <lastBuildDate>${rfc822(latest)}</lastBuildDate>
${items}
  </channel>
</rss>
`;
}

/* ================================================================
 * 7. 输出管理
 * ================================================================ */

function safeRemove(siteDir, name) {
  if (PROTECTED_ENTRIES.has(name)) throw new Error(`拒绝删除受保护的目录或文件：${name}`);
  const root = path.resolve(siteDir);
  const target = path.resolve(root, name);
  if (path.dirname(target) !== root) throw new Error(`拒绝删除站点目录以外的路径：${name}`);
  fs.rmSync(target, { recursive: true, force: true });
}

export function stripExternalFonts(html) {
  return html
    .replace(/<link\b[^>]*\bhref=["']https?:\/\/fonts\.(?:googleapis|gstatic)\.com[^>]*>/gi, '')
    .replace(/@import\s+url\(\s*["']?https?:\/\/fonts\.googleapis\.com[^)]*\)\s*;?/gi, '');
}

function copyGames(gamesRoot, siteDir, quiet) {
  const copied = [];
  for (const game of GAME_COPIES) {
    const sources = game.files.map(([from, to]) => [path.join(gamesRoot, from), to]);
    const missing = sources.filter(([from]) => !fs.existsSync(from));
    if (missing.length) {
      log(quiet, `  · 跳过小游戏 ${game.id}：缺少 ${missing.map(([from]) => path.relative(gamesRoot, from)).join(', ')}`);
      continue;
    }
    for (const [from, to] of sources) {
      const dest = path.join(siteDir, 'games', game.id, to);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (game.transform && to.endsWith('.html')) writeFile(dest, game.transform(fs.readFileSync(from, 'utf8')));
      else fs.copyFileSync(from, dest);
    }
    copied.push(game.id);
  }
  return copied;
}

/* ================================================================
 * 8. 主流程
 * ================================================================ */

export async function buildSite({
  root = REPO_ROOT,
  contentDir = path.join(root, 'content'),
  siteDir = path.join(root, 'site'),
  gamesRoot = root,
  siteUrl = process.env.SITE_URL || '',
  quiet = false,
} = {}) {
  const site = readJson(path.join(contentDir, 'site.json'), null);
  if (!site) throw new Error(`找不到 ${path.join(contentDir, 'site.json')}`);
  const toolbox = readJson(path.join(contentDir, 'toolbox.json'), { intro: '', groups: [] });
  const games = readJson(path.join(contentDir, 'games.json'), { intro: '', items: [] });

  for (const e of site.emails || []) {
    if (/@/.test(String(e.user)) || /@/.test(String(e.domain))) {
      throw new Error('site.json 的邮箱需要拆成 user 和 domain 两段，不能写完整地址');
    }
  }

  const catMap = new Map(site.categories.map((c, i) => [c.id, { ...c, hue: hueAt(CAT_HUES, i) }]));
  const { notes: published, drafts } = loadNotes(contentDir, new Set(catMap.keys()));

  // PDF：全部复制；没有被笔记引用的自动生成 study 笔记
  const pdfDir = path.join(contentDir, 'pdfs');
  const pdfNames = listPdfs(contentDir);
  const pdfSizes = new Map();
  const dates = {};
  for (const name of pdfNames) {
    const stat = fs.statSync(path.join(pdfDir, name));
    pdfSizes.set(name, formatSize(stat.size));
    dates[name] = localDate(stat.mtime);
  }
  for (const note of published) {
    if (note.pdf && !pdfSizes.has(note.pdf)) throw new Error(`${note.file}: 找不到 content/pdfs/${note.pdf}`);
  }
  const orphans = discoverOrphanPdfs(pdfNames, published, { dates });
  const notes = [...published, ...orphans];

  // 渲染正文
  for (const note of notes) {
    note.rendered = renderMarkdown(note.body);
    const plain = markdownToPlain(note.body);
    note.plain = plain;
    note.minutes = readingMinutes(plain, (note.body.match(/^[ \t]*(?:`{3,}|~{3,})/gm) || []).length / 2);
    note.words = countWords(plain);
    if (!note.summary) note.summary = plain.slice(0, 110) + (plain.length > 110 ? '…' : '');
    note.categoryName = catMap.get(note.category).name;
  }
  notes.sort((a, b) => lastTouched(b).localeCompare(lastTouched(a)) || b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));

  const counts = new Map();
  for (const n of notes) counts.set(n.category, (counts.get(n.category) || 0) + 1);
  const newest = notes.length ? lastTouched(notes[0]) : localDate(new Date(0));
  const footerYear = newest.slice(0, 4);
  const realDates = notes.map(n => n.date).filter(d => d > '1970-01-01').sort();
  const earliest = realDates[0] || '';
  for (const note of notes) note.related = relatedNotes(note, notes);
  const ctx = { catMap, counts, toolbox, games, footerYear, pdfSizes, earliest, pdfCount: pdfNames.length };

  // 检查工具箱与小游戏里指向笔记的链接
  const slugs = new Set(notes.map(n => n.slug));
  const linked = [
    ...(toolbox.groups || []).flatMap(g => (g.items || []).map(i => i.guide)),
    ...(games.items || []).flatMap(g => [g.primaryUrl, g.secondaryUrl]),
    site.motto && site.motto.note,
  ].filter(u => typeof u === 'string' && u.startsWith('/notes/'));
  for (const url of linked) {
    if (!slugs.has(url.slice('/notes/'.length))) log(quiet, `  ! 注意：${url} 没有对应的已发布笔记`);
  }

  // 清理受管理的输出
  fs.mkdirSync(siteDir, { recursive: true });
  for (const name of MANAGED_DIRS) safeRemove(siteDir, name);
  for (const name of MANAGED_FILES) safeRemove(siteDir, name);

  // 页面
  writeFile(path.join(siteDir, 'index.html'), renderHome(site, notes, ctx));
  writeFile(path.join(siteDir, 'notes', 'index.html'), renderNotesIndex(site, notes, ctx));
  // 上一篇 = 更早的一篇，下一篇 = 更新的一篇
  notes.forEach((note, n) => {
    const html = renderNotePage(site, note, { ...ctx, prev: notes[n + 1] || null, next: notes[n - 1] || null });
    writeFile(path.join(siteDir, 'notes', note.slug, 'index.html'), html);
  });
  writeFile(path.join(siteDir, 'toolbox', 'index.html'), renderToolbox(site, toolbox, ctx));
  writeFile(path.join(siteDir, 'games', 'index.html'), renderGames(site, games, ctx));
  writeFile(path.join(siteDir, 'about', 'index.html'), renderAbout(site, ctx));

  // 文件
  fs.mkdirSync(path.join(siteDir, 'files'), { recursive: true });
  for (const name of pdfNames) fs.copyFileSync(path.join(pdfDir, name), path.join(siteDir, 'files', name));
  const gamesCopied = copyGames(gamesRoot, siteDir, quiet);

  // 搜索索引、RSS、robots
  const index = notes.map(n => ({
    slug: n.slug,
    url: noteUrl(n),
    title: n.title,
    category: n.category,
    categoryName: n.categoryName,
    hue: catMap.get(n.category).hue,
    minutes: n.minutes,
    tags: n.tags,
    date: n.date,
    updated: n.updated,
    hasPdf: Boolean(n.pdf),
    hasMath: n.rendered.hasMath,
    summary: n.summary,
    text: n.plain.slice(0, 3000),
  }));
  writeFile(path.join(siteDir, 'search-index.json'), JSON.stringify(index));
  writeFile(path.join(siteDir, 'feed.xml'), renderFeed(site, notes, siteUrl));
  writeFile(path.join(siteDir, 'robots.txt'), 'User-agent: *\nAllow: /\n');

  const result = {
    notes: notes.map(n => n.slug),
    drafts: drafts.map(n => n.slug),
    orphanPdfs: orphans.map(n => n.pdf),
    pdfs: pdfNames,
    games: gamesCopied,
  };
  log(quiet, `Notebook J 构建完成：${notes.length} 篇笔记（其中 ${orphans.length} 篇由 PDF 自动生成），${pdfNames.length} 个 PDF，${gamesCopied.length} 个小游戏，跳过 ${drafts.length} 篇草稿。`);
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildSite().catch(error => {
    console.error(`构建失败：${error.message}`);
    process.exitCode = 1;
  });
}
