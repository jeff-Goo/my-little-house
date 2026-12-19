#!/usr/bin/env node
/**
 * Notebook J 个人站测试：node --test tools/personal-site-test.mjs （或直接 node tools/personal-site-test.mjs）
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildSite,
  discoverOrphanPdfs,
  highlightCode,
  markdownToPlain,
  parseFrontmatter,
  renderMarkdown,
} from './build-site.mjs';
import { createRelayServer } from '../server/relay.mjs';
import { scanText } from '../.agents/skills/tri-agent-cowork/scripts/privacy-scan.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SITE = path.join(ROOT, 'site');
const STARTER_SLUGS = [
  'ai-api-workflow-and-key-safety',
  'note-workflow-markdown-latex-notability',
  'macos-ssh-tar-sync-pitfalls',
  'snake-auto-pathfinding-pdf',
  'youtube-reading-digest-method',
];

const read = rel => fs.readFileSync(path.join(SITE, rel), 'utf8');
const hashOf = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

let buildResult;
const preserved = new Map();

before(async () => {
  for (const rel of ['house/index.html', 'assets/hall.jpg']) {
    const file = path.join(SITE, rel);
    assert.ok(fs.existsSync(file), `构建前应已存在 site/${rel}`);
    preserved.set(rel, hashOf(file));
  }
  buildResult = await buildSite({ quiet: true });
});

describe('构建与保留', () => {
  test('buildSite 成功并且不动 site/house、site/assets 与手写源文件', () => {
    assert.ok(buildResult && Array.isArray(buildResult.notes));
    for (const [rel, hash] of preserved) {
      assert.ok(fs.existsSync(path.join(SITE, rel)), `site/${rel} 被删除了`);
      assert.equal(hashOf(path.join(SITE, rel)), hash, `site/${rel} 内容被改动了`);
    }
    for (const rel of ['style.css', 'app.js', 'favicon.svg', 'vendor/katex/katex.min.css']) {
      assert.ok(fs.existsSync(path.join(SITE, rel)), `site/${rel} 应该保留`);
    }
  });

  test('生成全部页面与文件', () => {
    for (const rel of [
      'index.html', 'notes/index.html', 'toolbox/index.html', 'games/index.html', 'about/index.html',
      'search-index.json', 'feed.xml', 'robots.txt', 'files/snake-auto-mode-algorithms.pdf',
      'games/snake/index.html', 'games/snake/ai.js',
    ]) {
      assert.ok(fs.existsSync(path.join(SITE, rel)), `缺少 site/${rel}`);
    }
    assert.match(read('index.html'), /Notebook J/);
  });

  test('打包的小游戏不再请求外部字体', () => {
    const gc = path.join(SITE, 'games/gc/index.html');
    if (!fs.existsSync(gc)) return;
    assert.doesNotMatch(fs.readFileSync(gc, 'utf8'), /fonts\.(?:googleapis|gstatic)\.com/);
  });
});

describe('五篇起始笔记', () => {
  test('全部构建成功', () => {
    for (const slug of STARTER_SLUGS) {
      assert.ok(buildResult.notes.includes(slug), `缺少笔记 ${slug}`);
      const html = read(`notes/${slug}/index.html`);
      assert.match(html, /<h1>/);
      assert.match(html, /class="prose"/);
    }
    const index = read('notes/index.html');
    for (const slug of STARTER_SLUGS) assert.ok(index.includes(`href="/notes/${slug}"`));
  });

  test('笔记首页先列五个分类，每个分类有自己的页面', () => {
    const site = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/site.json'), 'utf8'));
    const index = read('notes/index.html');
    assert.match(index, /class="drawer-grid"/);
    assert.ok(index.indexOf('drawer-grid') < index.indexOf('title-list'), '分类应排在全部标题之前');
    assert.doesNotMatch(index, /tag-chip|data-filter-bar/);
    const ids = site.categories.map(c => c.id);
    assert.deepEqual(ids, ['school', 'ai', 'sources', 'college', 'life']);
    for (const id of ids) {
      assert.ok(index.includes(`href="/notes/category/${id}"`), `缺少分类入口 ${id}`);
      const page = read(`notes/category/${id}/index.html`);
      assert.match(page, /class="cat-switch"/);
      assert.match(page, /aria-current="page"/);
    }
    assert.ok(read('notes/category/college/index.html').includes('href="/notes/snake-auto-pathfinding-pdf"'));
    assert.ok(!read('notes/category/college/index.html').includes('href="/notes/ai-api-workflow-and-key-safety"'));
  });

  test('KaTeX 在构建时渲染，页面没有残留的 $$', () => {
    const html = read('notes/note-workflow-markdown-latex-notability/index.html');
    assert.match(html, /class="katex"/);
    assert.match(html, /class="katex-display"/);
    assert.match(html, /\/site\/vendor\/katex\/katex\.min\.css/);
    assert.ok(!html.includes('$$'), '不应出现未渲染的 $$');
    assert.match(html, /<time datetime="2026-12-18">/);
  });

  test('代码块里的 $ 不会被当成公式', () => {
    const html = read('notes/ai-api-workflow-and-key-safety/index.html');
    assert.doesNotMatch(html, /class="katex"/);
    assert.doesNotMatch(html, /katex\.min\.css/);
    assert.match(html, /<span class="tok-var">\$OPENAI_API_KEY<\/span>/);
  });

  test('代码高亮与复制按钮', () => {
    const html = read('notes/note-workflow-markdown-latex-notability/index.html');
    assert.match(html, /class="code-block" data-lang="python"/);
    assert.match(html, /<button type="button" class="code-copy">复制代码<\/button>/);
    assert.match(html, /<span class="tok-keyword">import<\/span>/);
    assert.match(html, /<span class="tok-cmd">\\documentclass<\/span>/);
    const tar = read('notes/macos-ssh-tar-sync-pitfalls/index.html');
    assert.match(tar, /<span class="tok-builtin">tar<\/span>/);
    assert.match(tar, /<span class="tok-attr">--no-xattrs<\/span>/);
  });

  test('PDF 阅读器', () => {
    const html = read('notes/snake-auto-pathfinding-pdf/index.html');
    assert.match(html, /<iframe class="pdf-frame" src="\/files\/snake-auto-mode-algorithms\.pdf#view=FitH"/);
    assert.match(html, /download="snake-auto-mode-algorithms\.pdf"/);
    assert.match(html, /跳到 PDF 阅读器/);
    assert.match(html, /\d+ KB|\d+\.\d MB/);
    assert.match(html, /href="\/games\/snake\/"/);
  });

  test('提示块、表格与目录', () => {
    const html = read('notes/macos-ssh-tar-sync-pitfalls/index.html');
    assert.match(html, /class="callout callout-note"/);
    assert.match(html, /class="callout callout-tip"/);
    assert.match(html, /class="callout callout-warning"/);
    assert.match(html, /<table>/);
    assert.match(html, /class="toc-side"/);
    assert.match(html, /<details class="toc-mobile">/);
    assert.match(html, /<ol start="2">/);
  });

  test('搜索索引与 RSS', () => {
    const index = JSON.parse(read('search-index.json'));
    assert.ok(Array.isArray(index) && index.length >= STARTER_SLUGS.length);
    const keys = ['slug', 'url', 'title', 'category', 'categoryName', 'tags', 'date', 'updated', 'hasPdf', 'hasMath', 'summary', 'text'];
    for (const item of index) for (const key of keys) assert.ok(key in item, `索引缺少字段 ${key}`);
    const snake = index.find(i => i.slug === 'snake-auto-pathfinding-pdf');
    assert.equal(snake.hasPdf, true);
    assert.equal(index.find(i => i.slug === 'note-workflow-markdown-latex-notability').hasMath, true);
    const feed = read('feed.xml');
    assert.match(feed, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    assert.match(feed, /<rss version="2\.0">/);
    assert.equal((feed.match(/<item>/g) || []).length, (feed.match(/<\/item>/g) || []).length);
    assert.doesNotMatch(feed, /<author>/);
  });
});

describe('Markdown 渲染细节', () => {
  test('frontmatter 解析', () => {
    const { data, body } = parseFrontmatter('---\ntitle: "你好"\ntags: [a, b]\nlist:\n  - x\n  - y\npinned: true\n---\n正文');
    assert.equal(data.title, '你好');
    assert.deepEqual(data.tags, ['a', 'b']);
    assert.deepEqual(data.list, ['x', 'y']);
    assert.equal(data.pinned, true);
    assert.equal(body, '正文');
  });

  test('行内代码与代码块里的 $ 受保护', () => {
    const r = renderMarkdown('价格写作 `$a$`，公式是 $b^2$。\n\n```bash\necho "$HOME and $PATH"\n```\n');
    assert.equal(r.hasMath, true);
    assert.match(r.html, /<code>\$a\$<\/code>/);
    assert.match(r.html, /class="katex"/);
    const plain = renderMarkdown('```js\nconst a = `${x}$`;\n```\n');
    assert.equal(plain.hasMath, false);
  });

  test('高亮会转义 HTML', () => {
    const out = highlightCode('if (a < b && c > d) { return "<x>"; }', 'js');
    assert.ok(!out.includes('<x>'));
    assert.match(out, /&lt; b &amp;&amp; c &gt;/);
  });

  test('链接不允许 javascript: 协议', () => {
    const r = renderMarkdown('[点我](javascript:alert(1)) 和 [好链接](/notes)');
    assert.doesNotMatch(r.html, /href="javascript:/);
    assert.match(r.html, /<a href="\/notes">好链接<\/a>/);
  });

  test('纯文本提取去掉代码和公式标记', () => {
    const plain = markdownToPlain('## 标题\n\n正文 **加粗**\n\n```sh\nsecret-code\n```\n\n$$x$$');
    assert.ok(plain.includes('标题') && plain.includes('加粗'));
    assert.ok(!plain.includes('secret-code'));
  });
});

describe('孤立 PDF 自动收录与草稿排除', () => {
  test('discoverOrphanPdfs 只收录没被引用的 PDF', () => {
    const notes = [{ slug: 'a', pdf: 'used.pdf' }];
    const orphans = discoverOrphanPdfs(['used.pdf', 'Linear_Algebra-ch1.pdf', '手写笔记.pdf'], notes, { dates: { 'Linear_Algebra-ch1.pdf': '2026-03-04' } });
    assert.deepEqual(orphans.map(o => o.pdf), ['Linear_Algebra-ch1.pdf', '手写笔记.pdf']);
    assert.equal(orphans[0].slug, 'linear-algebra-ch1');
    assert.equal(orphans[0].category, 'college');
    assert.equal(discoverOrphanPdfs(['x-y-z.pdf'], [], { category: 'school' })[0].category, 'school');
    assert.equal(orphans[0].date, '2026-03-04');
    assert.match(orphans[1].slug, /^pdf-[0-9a-f]{8}$/);
  });

  test('临时目录完整构建：自动生成 PDF 笔记、跳过草稿与 private', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nbj-test-'));
    try {
      const contentDir = path.join(tmp, 'content');
      const siteDir = path.join(tmp, 'site');
      fs.mkdirSync(path.join(contentDir, 'notes'), { recursive: true });
      fs.mkdirSync(path.join(contentDir, 'pdfs'), { recursive: true });
      fs.mkdirSync(path.join(contentDir, 'private'), { recursive: true });
      fs.mkdirSync(path.join(siteDir, 'house'), { recursive: true });
      fs.copyFileSync(path.join(ROOT, 'content/site.json'), path.join(contentDir, 'site.json'));
      fs.writeFileSync(path.join(siteDir, 'house/index.html'), 'keep me');
      fs.writeFileSync(path.join(siteDir, 'style.css'), '/* keep */');
      const pdf = '%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n';
      fs.writeFileSync(path.join(contentDir, 'pdfs/used.pdf'), pdf);
      fs.writeFileSync(path.join(contentDir, 'pdfs/Orphan_Lecture-01.pdf'), pdf);
      fs.writeFileSync(path.join(contentDir, 'notes/2026-01-02-hello.md'),
        '---\ntitle: 你好\nslug: hello\ndate: 2026-01-02\ncategory: life\npdf: used.pdf\ndraft: false\n---\n\n## 第一节\n\n正文。\n');
      fs.writeFileSync(path.join(contentDir, 'notes/2026-01-03-secret.md'),
        '---\ntitle: 草稿\nslug: secret\ndate: 2026-01-03\ncategory: life\ndraft: true\n---\n\n还没写完。\n');
      fs.writeFileSync(path.join(contentDir, 'private/2026-01-04-private.md'),
        '---\ntitle: 私密\nslug: private-note\ndate: 2026-01-04\ncategory: life\n---\n\n私密内容。\n');

      const result = await buildSite({ contentDir, siteDir, gamesRoot: tmp, quiet: true, siteUrl: '' });
      assert.deepEqual(result.drafts, ['secret']);
      assert.deepEqual(result.orphanPdfs, ['Orphan_Lecture-01.pdf']);
      assert.ok(result.notes.includes('hello'));
      assert.ok(result.notes.includes('orphan-lecture-01'));
      assert.ok(!result.notes.includes('secret'));
      assert.ok(!result.notes.includes('private-note'));
      assert.ok(!fs.existsSync(path.join(siteDir, 'notes/secret')));
      assert.ok(!fs.existsSync(path.join(siteDir, 'notes/private-note')));

      const orphanHtml = fs.readFileSync(path.join(siteDir, 'notes/orphan-lecture-01/index.html'), 'utf8');
      assert.match(orphanHtml, /src="\/files\/Orphan_Lecture-01\.pdf#view=FitH"/);
      assert.ok(fs.existsSync(path.join(siteDir, 'files/Orphan_Lecture-01.pdf')));
      assert.ok(fs.existsSync(path.join(siteDir, 'files/used.pdf')));
      const index = JSON.parse(fs.readFileSync(path.join(siteDir, 'search-index.json'), 'utf8'));
      assert.equal(index.find(i => i.slug === 'orphan-lecture-01').category, 'college');
      assert.ok(!index.some(i => i.slug === 'secret'));

      assert.equal(fs.readFileSync(path.join(siteDir, 'house/index.html'), 'utf8'), 'keep me');
      assert.equal(fs.readFileSync(path.join(siteDir, 'style.css'), 'utf8'), '/* keep */');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('隐私', () => {
  test('生成的页面、索引和 RSS 里没有完整邮箱地址', () => {
    const files = walk(SITE).filter(f => {
      const rel = path.relative(SITE, f).split(path.sep).join('/');
      if (/^(?:vendor|house|assets)\//.test(rel)) return false; // 不是构建产物
      return /\.html$/.test(rel) || rel === 'search-index.json' || rel === 'feed.xml';
    });
    assert.ok(files.length > 10);
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      const findings = scanText(text, file).filter(f => f.rule === 'email' || f.rule === 'home-path' || f.rule === 'secret-token' || f.rule === 'private-ipv4');
      assert.deepEqual(findings, [], `${path.relative(ROOT, file)} 含有隐私信息`);
      assert.ok(!/goujiafan\d*@/i.test(text));
    }
  });

  test('关于页用拆分的 data 属性提供邮箱', () => {
    const about = read('about/index.html');
    assert.match(about, /data-email-user="goujiafan"/);
    assert.match(about, /data-email-domain="outlook\.com"/);
    assert.match(about, /data-email-copy/);
    assert.match(about, /data-email-write/);
    assert.match(about, /https:\/\/github\.com\/jeff-Goo/);
  });

  test('客户端脚本只在运行时组装邮箱', () => {
    const app = fs.readFileSync(path.join(SITE, 'app.js'), 'utf8');
    assert.ok(app.includes("'\\u0040'"));
    assert.doesNotMatch(app, /innerHTML/);
  });
});

describe('relay 静态路由', () => {
  let relay;
  let base;
  let port;

  before(async () => {
    relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 });
    const address = await relay.start();
    port = address.port;
    base = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await relay?.close();
  });

  async function get(pathname) {
    const res = await fetch(base + pathname, { redirect: 'manual' });
    const body = await res.text();
    return { status: res.status, headers: res.headers, body };
  }

  function rawStatus(rawPath) {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: rawPath, method: 'GET', agent: false }, res => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.end();
    });
  }

  test('首页与房间邀请跳转', async () => {
    const home = await get('/');
    assert.equal(home.status, 200);
    assert.match(home.body, /Notebook J/);

    const timeline = await get('/?from=timeline');
    assert.equal(timeline.status, 200);
    assert.match(timeline.body, /Notebook J/);

    const invite = await get('/?room=aaaa1111&invite=bbbb2222');
    assert.equal(invite.status, 302);
    assert.equal(invite.headers.get('location'), '/arcade/?room=aaaa1111&invite=bbbb2222');
  });

  test('各个栏目', async () => {
    for (const p of ['/notes', '/notes/', '/notes/category/ai', '/notes/note-workflow-markdown-latex-notability', '/toolbox', '/games', '/about']) {
      const r = await get(p);
      assert.equal(r.status, 200, `${p} 应返回 200`);
      assert.match(r.body, /Notebook J/);
    }
    const house = await get('/house');
    assert.equal(house.status, 200);
    assert.match(house.body, /我的小屋 · 七扇门/);
    const health = await get('/healthz');
    assert.equal(health.status, 200);
  });

  test('小游戏目录补斜杠', async () => {
    const redirect = await get('/games/snake');
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), '/games/snake/');
    const game = await get('/games/snake/');
    assert.equal(game.status, 200);
    assert.match(game.body, /<canvas/);
  });

  test('PDF、搜索索引与 RSS', async () => {
    const pdf = await fetch(`${base}/files/snake-auto-mode-algorithms.pdf`);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    const bytes = Buffer.from(await pdf.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');

    const index = await get('/search-index.json');
    assert.equal(index.status, 200);
    assert.ok(Array.isArray(JSON.parse(index.body)));

    const feed = await get('/feed.xml');
    assert.equal(feed.status, 200);
    assert.match(feed.headers.get('content-type'), /xml/);
    assert.match(feed.body, /<rss version="2\.0">/);

    const css = await get('/site/style.css');
    assert.equal(css.status, 200);
    const favicon = await get('/favicon.svg');
    assert.equal(favicon.status, 200);
  });

  test('目录穿越与非公开路径返回 404', async () => {
    for (const p of [
      '/notes/../server/relay.mjs',
      '/files/../server/relay.mjs',
      '/server/relay.mjs',
      '/notes/..%2f..%2fserver%2frelay.mjs',
      '/files/%2e%2e/server/relay.mjs',
      '/site/../server/relay.mjs',
    ]) {
      assert.equal(await rawStatus(p), 404, `${p} 应返回 404`);
    }
    assert.equal((await get('/server/relay.mjs')).status, 404);
  });
});
