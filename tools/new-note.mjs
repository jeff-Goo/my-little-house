#!/usr/bin/env node
/**
 * 新建一篇 Notebook J 笔记
 *
 *   node tools/new-note.mjs <guides|fixes|study|digest|life> "文章标题" [--slug custom-slug] [--pdf file.pdf] [--draft]
 *
 * 会生成 content/notes/YYYY-MM-DD-<slug>.md，并按分类预填好小标题。已存在的文件绝不覆盖。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const CATEGORIES = ['guides', 'fixes', 'study', 'digest', 'life'];

export const TEMPLATES = {
  guides: ['## 适用场景与环境', '- 系统 / 版本：\n- 适合谁：', '## 配置步骤', '1. ', '## 验证是否生效', '', '## 常见坑点', '- '],
  fixes: ['## 问题现象', '报错信息或异常表现：\n\n```text\n\n```', '## 排查过程与根因', '', '## 解决步骤', '1. ', '## 以后怎么避免', '- '],
  study: ['## 核心结论与公式', '- ', '## 推导与理解', '', '## 例题或代码验证', '', '## 还没想通的地方', '- '],
  digest: ['## 来源信息', '- 标题：\n- 作者 / 频道：\n- 链接：\n- 消化日期：', '## 三句话核心收获', '1. \n2. \n3. ', '## 重点摘记', '- ', '## 个人思考与行动', '- [ ] 本周小动作：'],
  life: ['## 这段时间做了什么', '- ', '## 收获与感受', '', '## 接下来想做的', '- '],
};

function usage(message) {
  if (message) console.error(`错误：${message}\n`);
  console.error('用法：node tools/new-note.mjs <guides|fixes|study|digest|life> "文章标题" [--slug custom-slug] [--pdf file.pdf] [--draft]');
  process.exitCode = 2;
}

export function makeSlug(title) {
  const ascii = String(title)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  if (ascii.length >= 3) return ascii;
  return 'note-' + crypto.createHash('sha1').update(String(title)).digest('hex').slice(0, 6);
}

function today() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function yamlString(value) {
  return JSON.stringify(String(value));
}

export function noteSource({ category, title, slug, date, pdf = '', draft = false }) {
  const front = [
    '---',
    `title: ${yamlString(title)}`,
    `slug: ${slug}`,
    `date: ${date}`,
    `updated: ${date}`,
    `category: ${category}`,
    'tags: []',
    'summary: ""',
    'pinned: false',
    ...(pdf ? [`pdf: ${pdf}`] : []),
    `draft: ${draft ? 'true' : 'false'}`,
    '---',
  ].join('\n');
  const parts = TEMPLATES[category];
  const sections = [];
  for (let i = 0; i < parts.length; i += 2) sections.push(`${parts[i]}\n\n${parts[i + 1]}`.trimEnd());
  const intro = pdf
    ? '一两句话说明这份 PDF 讲了什么、适合什么时候翻。下方会自动嵌入 PDF 阅读器。'
    : '一两句话说明这篇笔记要解决什么问题。';
  return `${front}\n\n${intro}\n\n${sections.join('\n\n')}\n`;
}

export function parseArgs(argv) {
  const args = [...argv];
  const opts = { slug: '', pdf: '', draft: false, positional: [] };
  while (args.length) {
    const arg = args.shift();
    if (arg === '--slug' || arg === '--pdf') {
      const value = args.shift();
      if (!value || value.startsWith('--')) throw new Error(`${arg} 后面需要一个值`);
      opts[arg.slice(2)] = value;
    } else if (arg === '--draft') {
      opts.draft = true;
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg.startsWith('--')) {
      throw new Error(`不认识的参数 ${arg}`);
    } else {
      opts.positional.push(arg);
    }
  }
  return opts;
}

export function createNote({ root = REPO_ROOT, category, title, slug = '', pdf = '', draft = false, date = today() }) {
  if (!CATEGORIES.includes(category)) throw new Error(`分类需要是 ${CATEGORIES.join(' / ')} 之一`);
  if (!title || !String(title).trim()) throw new Error('需要文章标题');
  const finalSlug = slug || makeSlug(title);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(finalSlug)) throw new Error(`slug「${finalSlug}」只能包含小写字母、数字和连字符`);
  const pdfName = pdf ? path.basename(pdf) : '';
  if (pdfName && !/\.pdf$/i.test(pdfName)) throw new Error('--pdf 需要是 .pdf 文件名');

  const notesDir = path.join(root, 'content', 'notes');
  fs.mkdirSync(notesDir, { recursive: true });
  const existing = fs.readdirSync(notesDir).find(f => f.endsWith(`-${finalSlug}.md`) || f === `${finalSlug}.md`);
  if (existing) throw new Error(`已经有同 slug 的笔记：content/notes/${existing}（不会覆盖）`);
  const file = path.join(notesDir, `${date}-${finalSlug}.md`);
  const source = noteSource({ category, title: String(title).trim(), slug: finalSlug, date, pdf: pdfName, draft });
  fs.writeFileSync(file, source, { flag: 'wx' });
  return { file, slug: finalSlug, pdfMissing: Boolean(pdfName) && !fs.existsSync(path.join(root, 'content', 'pdfs', pdfName)) };
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    return usage(error.message);
  }
  if (opts.help) return usage();
  const [category, title] = opts.positional;
  if (!category || !title) return usage('需要分类和文章标题');
  try {
    const result = createNote({ category, title, slug: opts.slug, pdf: opts.pdf, draft: opts.draft });
    const rel = path.relative(REPO_ROOT, result.file);
    console.log(`已新建：${rel}`);
    if (result.pdfMissing) console.log(`提醒：记得把 ${path.basename(opts.pdf)} 放进 content/pdfs/`);
    console.log(opts.draft ? '这是一篇草稿（draft: true），构建时会被跳过。' : '写完后运行 node tools/build-site.mjs 生成网页。');
  } catch (error) {
    console.error(`没有新建：${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
