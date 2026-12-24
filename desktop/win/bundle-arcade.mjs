// bundle-arcade.mjs - copies the house's pages for the app and joins its scripts and stylesheets in the copy.
//   node desktop/win/bundle-arcade.mjs <src-arcade> <dst-arcade>
// The same steps as desktop/mac/build-app.sh: change both together. The source folder is only read.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const LIMIT = 2 * 1024 * 1024;                        // arcade_server.cpp keeps files up to this size in memory
const fail = why => { throw new Error('bundle: ' + why); };

const [from, to] = process.argv.slice(2).map(argument => path.resolve(argument));
if (!from || !to || process.argv.length !== 4) {
  console.error('Usage: node bundle-arcade.mjs <src-arcade> <dst-arcade>');
  process.exit(2);
}
const within = (inner, outer) => {
  const way = path.relative(outer, inner);
  return way === '' || (!path.isAbsolute(way) && way.split(path.sep)[0] !== '..');
};
if (!fs.existsSync(path.join(from, 'index.html'))) fail(`no index.html in ${from}`);
if (within(to, from) || within(from, to)) fail('the two folders must be apart');
if (fs.existsSync(to) && fs.readdirSync(to).length) fail(`${to} is not empty`);

// 1. Runtime assets, without macOS metadata and the internal documents.
let files = 0;
function copy(source, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || (entry.isDirectory() && entry.name === 'docs')) continue;
    const a = path.join(source, entry.name), b = path.join(target, entry.name);
    if (entry.isDirectory()) copy(a, b);
    else if (entry.isFile()) { fs.copyFileSync(a, b); files++; }
    else fail(`${a} is neither a file nor a folder`);
  }
}
copy(from, to);
console.log(`Copied ${files} files`);

// 2. Scripts: exactly the template's list, in its order. A Windows checkout may have CRLF line ends: read them as LF.
const read = name => fs.readFileSync(path.join(to, name), 'utf8').replaceAll('\r\n', '\n');
let html = read('index.html');
const template = html.match(/<template id="houseScripts">\n([\s\S]*?)<\/template>/);
if (!template) fail('no houseScripts template');
const names = [...template[1].matchAll(/<script src="([^"?#:]+)"><\/script>/g)].map(m => m[1]);
if (!names.length || new Set(names).size !== names.length) fail('unexpected script list');
// The cut must stay between saves.js and touch.js. saves.js opens the menu while it loads and asks
// `typeof touchPad`: false across two scripts, but a ReferenceError inside one, where the later
// const already exists. The same goes for functions of home.js, which would be hoisted.
const cut = names.indexOf('touch.js'), saves = names.indexOf('saves.js');
if (saves < 0 || cut <= saves || names.indexOf('home.js') < cut) fail('script order changed: choose a new cut');

function bundle(file, list) {
  const owner = new Map();
  const parts = list.map(name => {
    const source = read(name);
    for (const [, fn] of source.matchAll(/^(?:async )?function\*? (\w+)/gm)) {
      if (owner.has(fn)) fail(`${fn}() is in both ${owner.get(fn)} and ${name}`);
      owner.set(fn, name);
    }
    return source;
  });
  const source = "'use strict';\n" + parts.join('\n;\n') + '\n';
  new vm.Script(source, { filename: file });          // also catches a name declared twice
  const size = Buffer.byteLength(source);
  if (size > LIMIT) fail(`${file} is ${size} bytes`);
  fs.writeFileSync(path.join(to, file), source);
  console.log(`Bundled ${list.length} scripts into ${file} (${Math.round(size / 1024)} KB)`);
}
bundle('house-part1.js', names.slice(0, cut));
bundle('house-part2.js', names.slice(cut));
html = html.replace(template[0], () => '<template id="houseScripts">\n' +
  '<script src="house-part1.js"></script>\n<script src="house-part2.js"></script>\n</template>');

// 3. Stylesheets: one file where the first link stood.
const LINK = /<link rel="stylesheet" href="([^"?#:]+)">\n?/g;
const sheets = [...html.matchAll(LINK)].map(m => m[1]);
if (!sheets.length) fail('no stylesheets');
const css = sheets.map(name => {
  const source = read(name);
  if (name.includes('/') || /@import|@charset/.test(source)) fail(`${name} cannot be joined`);
  return source;
}).join('\n') + '\n';
fs.writeFileSync(path.join(to, 'house-bundle.css'), css);
console.log(`Bundled ${sheets.length} stylesheets into house-bundle.css (${Math.round(Buffer.byteLength(css) / 1024)} KB)`);
let first = true;
html = html.replace(LINK, () => {
  const link = first ? '<link rel="stylesheet" href="house-bundle.css">\n' : '';
  first = false;
  return link;
});
fs.writeFileSync(path.join(to, 'index.html'), html);
