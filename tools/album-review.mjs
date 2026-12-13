// 回忆馆 · 相册时间线集成测试（只使用 harness 提供的 run/check/wait/view/shot/tap/send）
// Browser-side helpers are plain functions serialized with toString(); no backticks are used.

function install(special) {
  const roll = window.roll = { orig: albums, special: special };
  roll.sleep = ms => new Promise(r => setTimeout(r, ms));
  roll.lib = () => document.querySelector('.albumLibrary');
  roll.cards = () => Array.from(document.querySelectorAll(
    '.albumLibrary-photo button[data-album-index][data-photo-index], button.albumLibrary-photo[data-album-index][data-photo-index]'));
  roll.keys = () => roll.cards().map(b => b.dataset.albumIndex + ':' + b.dataset.photoIndex);
  roll.pager = () => Array.from(document.querySelectorAll('.albumLibrary-pager button'));
  roll.pick = async (i, v) => {
    const s = document.querySelectorAll('.albumLibrary select')[i];
    s.value = v; s.dispatchEvent(new Event('change', { bubbles: true }));
    await roll.sleep(150); return roll.keys();
  };
  roll.search = async q => {
    const s = document.querySelector('.albumLibrary input[type=search]');
    s.value = q; s.dispatchEvent(new Event('input', { bubbles: true }));
    await roll.sleep(150); return roll.keys();
  };
  roll.step = async which => {
    const b = roll.pager(); const btn = which === 'next' ? b[b.length - 1] : b[0];
    if (!btn || btn.disabled) return null;
    btn.click(); await roll.sleep(150); return roll.keys();
  };
  roll.all = async () => { // collect every page, then walk back to page 1
    let out = roll.keys(), page;
    for (let i = 0; i < 20 && (page = await roll.step('next')); i++) out = out.concat(page);
    for (let i = 0; i < 20 && await roll.step('prev'); i++);
    return out;
  };
  roll.expect = dir => {
    const list = [];
    albums.forEach((a, ai) => a.photos.forEach((p, pi) => list.push([ai + ':' + pi, p.taken])));
    list.sort((x, y) => x[1] == null ? 1 : y[1] == null ? -1 : dir === 'newest' ? y[1] - x[1] : x[1] - y[1]);
    return list.map(x => x[0]);
  };
  roll.open = (a, p) => {
    const b = roll.cards().find(x => x.dataset.albumIndex === String(a) && x.dataset.photoIndex === String(p));
    if (b) b.click(); return !!b;
  };
  roll.postcard = seed => new Promise(done => { // 原创生成式明信片：山丘、月亮、水面、松树
    const c = document.createElement('canvas'); c.width = 400; c.height = 300;
    const g = c.getContext('2d');
    const pals = [['#1d2b53', '#7e2553', '#ff9eaa', '#2b5f4a', '#0d1a14'], ['#0b3954', '#087e8b', '#bfd7ea', '#3c6e47', '#102a1c'],
      ['#2e1f47', '#c05746', '#f6c28b', '#5b7553', '#1b2416'], ['#14213d', '#4a4e69', '#c9ada7', '#386641', '#0f1f12'],
      ['#3d2c8d', '#916bbf', '#ffd6e0', '#43766c', '#142019']];
    const p = pals[seed % pals.length];
    let s = seed * 7919 % 233280;
    const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
    const sky = g.createLinearGradient(0, 0, 0, 200);
    sky.addColorStop(0, p[0]); sky.addColorStop(1, p[2]); g.fillStyle = sky; g.fillRect(0, 0, 400, 300);
    const mx = 60 + rnd() * 280, my = 45 + rnd() * 45;
    const glow = g.createRadialGradient(mx, my, 6, mx, my, 70);
    glow.addColorStop(0, 'rgba(255,250,225,0.8)'); glow.addColorStop(1, 'rgba(255,250,225,0)');
    g.fillStyle = glow; g.fillRect(0, 0, 400, 200);
    g.fillStyle = '#fff8dc'; g.beginPath(); g.arc(mx, my, 15 + rnd() * 6, 0, Math.PI * 2); g.fill();
    for (let layer = 0; layer < 3; layer++) {
      g.globalAlpha = 0.45 + layer * 0.27; g.fillStyle = layer === 2 ? p[3] : p[1];
      g.beginPath(); g.moveTo(0, 200);
      const base = 125 + layer * 25, amp = 14 + rnd() * 16;
      for (let x = 0; x <= 400; x += 16) g.lineTo(x, base + Math.sin(x / (45 + layer * 20) + seed + layer) * amp);
      g.lineTo(400, 200); g.closePath(); g.fill();
    }
    g.globalAlpha = 1;
    const water = g.createLinearGradient(0, 200, 0, 300);
    water.addColorStop(0, p[2]); water.addColorStop(1, p[0]); g.fillStyle = water; g.fillRect(0, 200, 400, 100);
    g.fillStyle = 'rgba(255,248,220,0.55)';
    for (let i = 0; i < 8; i++) g.fillRect(mx - 14 + rnd() * 10, 208 + i * 11, 12 + rnd() * 16, 2);
    g.fillStyle = p[4];
    for (let i = 0; i < 7; i++) {
      const x = rnd() * 400, h = 28 + rnd() * 44;
      for (let t = 0; t < 3; t++) {
        g.beginPath(); g.moveTo(x, 200 - h + t * h * 0.22);
        g.lineTo(x - h * (0.18 + t * 0.07), 200 - h * 0.45 + t * h * 0.2);
        g.lineTo(x + h * (0.18 + t * 0.07), 200 - h * 0.45 + t * h * 0.2); g.fill();
      }
      g.fillRect(x - 2, 200 - h * 0.1, 4, h * 0.1);
    }
    g.strokeStyle = '#fffaf0'; g.lineWidth = 12; g.strokeRect(6, 6, 388, 288);
    c.toBlob(done, 'image/jpeg', 0.86);
  });
  roll.build = async () => {
    const day = 864e5, now = new Date();
    const plan = [['海边旅行', ['灯塔与晚霞', '退潮的沙滩', '去年今日的码头', '贝壳收藏', '海风', '无日期的旧照', '渔船归港', '夜色海湾']],
      ['山中小住', ['松林小径', '云海日出', '溪边短片', '原始说明', '雨后山谷', '星空营地', '告别山屋']]];
    const made = []; let seed = 1;
    for (let a = 0; a < plan.length; a++) {
      const photos = [];
      for (let i = 0; i < plan[a][1].length; i++) {
        const card = await roll.postcard(seed++);
        photos.push({ name: 'IMG_000' + (i + 1) + '.jpg', taken: now.getTime() - (2 + a * 11 + i * 17) * day,
          thumb: card, blob: card, video: false, caption: plan[a][1][i] });
      }
      made.push({ name: plan[a][0], photos: photos, wall: {}, typed: {} });
    }
    made[0].photos[2].taken = new Date(now.getFullYear() - (now.getMonth()===1&&now.getDate()===29?4:1), now.getMonth(), now.getDate(), 12).getTime();
    made[0].photos[5].taken = null;
    made[1].photos[2].video = true;
    made[0].wall = { 'IMG_0001.jpg': made[0].photos[0].taken, 'IMG_0004.jpg': made[0].photos[3].taken };
    made[1].wall = { 'IMG_0006.jpg': made[1].photos[5].taken };
    made[1].typed = { 'IMG_0004.jpg': roll.special };
    albums = made;
    return made.reduce((n, a) => n + a.photos.length, 0);
  };
  albums = [];
  return true;
}

const call = (fn, ...args) => '(' + fn.toString() + ')(' + args.map(a => JSON.stringify(a)).join(',') + ')';
const SPECIAL = '萤火虫之夜 <b>粗体</b> & "双引号" \'单引号\' 反斜杠\\ ${x} </script> 100% #标签 😀 —— 很长很长的手写说明文字';

export async function albumReview({ run, check, wait, view, shot, tap, send }) {
  const openDesk = async () => { await run('timeline(), true'); await wait(350); };
  const closeDesk = async () => { await run('(typeof desk !== "undefined" && desk && desk.close && desk.close(), true)'); await wait(350); };
  await view(1280, 800);
  await run(call(install, SPECIAL));
  try {
    await run('travel("回忆馆").then(function () { return true; })');
    await check('entered memory room', 'scene', '回忆馆');

    await openDesk(); // 空相册
    await check('library opens', '!!roll.lib()');
    await check('empty state shown', '!!document.querySelector(".albumLibrary-empty")');
    await check('no cards when empty', 'roll.keys().length', 0);
    await closeDesk();

    await check('synthetic photos built', 'roll.build()', 15);
    await openDesk();
    await run('roll.pick(0, "all").then(function () { return roll.pick(1, "all"); })');
    await run('roll.pick(2, "newest").then(roll.all).then(function (a) { roll.got = a; return a.length; })');
    await check('newest order, null date last', 'roll.got', await run('roll.expect("newest")'));
    await check('newest: missing date at end', 'roll.got[roll.got.length - 1]', '0:5');
    await run('roll.pick(2, "oldest").then(roll.all).then(function (a) { roll.got = a; return a.length; })');
    await check('oldest order, null date last', 'roll.got', await run('roll.expect("oldest")'));
    await check('oldest: missing date at end', 'roll.got[roll.got.length - 1]', '0:5');
    await check('all 15 photos reachable', 'new Set(roll.got).size', 15);

    await run('roll.pick(2, "newest")'); // 翻页
    await run('roll.page1 = roll.keys(), roll.page1.length');
    await check('first page is partial', 'roll.page1.length > 0 && roll.page1.length < 15');
    await run('roll.step("next").then(function (k) { roll.page2 = k || []; return roll.page2.length; })');
    await check('next page differs', 'roll.page2.length > 0 && roll.page2.every(function (k) { return roll.page1.indexOf(k) < 0; })');
    await run('roll.step("prev")');
    await check('previous restores page 1', 'roll.keys()', await run('roll.page1'));

    await run('roll.search("灯塔")'); // 搜索
    await check('search plain caption', 'roll.keys()', ['0:0']);
    await run('roll.search(roll.special)');
    await check('search typed caption with special characters', 'roll.keys()', ['1:3']);
    await check('caption text/HTML not leaked to card', 'roll.cards().some(function (b) { var c = b.closest(".albumLibrary-photo") || b; return c.textContent.indexOf("萤火虫") >= 0 || c.textContent.indexOf("粗体") >= 0 || !!c.querySelector("b"); })', false);
    await run('roll.search("原始说明")');
    await check('typed caption replaces original', 'roll.keys().indexOf("1:3")', -1);
    await run('roll.search("zzz-找不到的回忆")');
    await check('no hits', 'roll.keys().length', 0);
    await check('clear button present', '!!document.querySelector(".albumLibrary-empty button")');
    await run('document.querySelector(".albumLibrary-empty button").click(), roll.sleep(200)');
    await check('clear resets search', 'document.querySelector(".albumLibrary input[type=search]").value', '');
    await check('clear restores cards', 'roll.keys().length > 0');

    await run('roll.pick(1, "today")'); // 过滤
    await check('today filter = last-year anniversary', 'roll.keys()', ['0:2']);
    await run('roll.pick(1, "wall")');
    await check('wall filter per album (same names)', 'roll.keys().sort()', ['0:0', '0:3', '1:5']);
    await run('roll.pick(1, "video")');
    await check('video filter', 'roll.keys()', ['1:2']);
    await run('roll.pick(1, "all").then(function () { return roll.pick(0, "1"); })');
    await check('album 1 keeps original indexes', 'roll.keys().length > 0 && roll.keys().every(function (k) { return k.indexOf("1:") === 0; })');
    await run('roll.pick(0, "0")');
    await check('album 0 only', 'roll.keys().every(function (k) { return k.indexOf("0:") === 0; })');
    await run('roll.pick(0, "all")');
    await shot('album-desktop');

    await run('roll.pick(0, "1")'); // 同名照片路由
    await check('click same-named card in album 1', 'roll.open(1, 0)');
    let routed = false;
    for (let i = 0; i < 40 && !routed; i++) { await wait(100); routed = await run('!switching && place === 1 && shown === 0'); }
    await check('travelled to gallery', 'place', 1);
    await check('viewer shown', 'shown===0 && !viewer.hidden');
    await check('shown photo is album 1 / IMG_0001', 'albums[place].photos[shown].caption==="松林小径"');
    await shot('viewer');
    await check('viewer actions available', "document.querySelectorAll('.viewer-actions button:not([hidden])').length",6);
    await check('star private by default',"document.querySelector('.viewer-star').getAttribute('aria-pressed')",'false');
    async function action(selector) {
      await run("document.querySelector('.viewer-"+selector+"').click()");
      for(let i=0;i<80&&await run('switching');i++)await wait(50);
      await check(selector+' commit finished','!switching');
    }
    await action('star');
    await check('explicit star stored', "onWall(albums[1],albums[1].photos[0])&&document.querySelector('.viewer-star').getAttribute('aria-pressed')==='true'");
    await action('star');
    await check('unstar leaves other album intact', "!onWall(albums[1],albums[1].photos[0])&&onWall(albums[0],albums[0].photos[0])");
    await run("roll.oldPrompt=window.prompt;window.prompt=()=>'<b>合成说明</b>'");
    await action('note');
    await check('literal caption with no markup',"words.textContent==='<b>合成说明</b>'&&!words.querySelector('b')");
    await run("window.prompt=()=>null");
    await action('note');
    await check('caption cancellation',"words.textContent==='<b>合成说明</b>'");
    await run("window.prompt=roll.oldPrompt");
    await check('viewer next still open',"document.querySelector('.viewer-next').click();shown===1 && !viewer.hidden");
    await check('viewer previous returns to index zero',"document.querySelector('.viewer-prev').click();shown===0 && !viewer.hidden");
    await check('viewer play state',"document.querySelector('.viewer-play').click();sliding && document.querySelector('.viewer-play').textContent==='停止'");
    await check('viewer stop state',"document.querySelector('.viewer-play').click();!sliding && document.querySelector('.viewer-play').textContent==='放映'");
    const {videoCheck}=await import('./video-check.mjs');
    await videoCheck({run,check,wait,shot});
    await check('inactive video hidden',"getComputedStyle(clip).display==='none'");
    await tap('Tab');
    await check('keyboard focus stays in viewer',"viewer.contains(document.activeElement)");
    await view(390,844);
    await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:3});
    await wait(180);
    const swipe=(type,x)=>send('Input.dispatchTouchEvent',{type,touchPoints:x===null?[]:[{x,y:350,id:1}]});
    await swipe('touchStart',280);await swipe('touchMove',210);await swipe('touchMove',90);await swipe('touchEnd',null);await wait(300);
    await check('swipe opens next without closing',"shown===1 && !viewer.hidden");
    await shot('viewer-phone');
    await send('Emulation.setTouchEmulationEnabled',{enabled:false});
    await run("document.querySelector('.viewer-close').click()");
    await wait(300);
    await check('viewer hidden', 'shown===-1 && viewer.hidden');
    await check('closed viewer releases media and words',"!bigImage.hasAttribute('src')&&!clip.hasAttribute('src')&&!words.textContent&&!caption.textContent");
    await run("albums[place].story='山谷的故事';readStory()");
    await check('story offers only close',"viewer.querySelectorAll('button:not([hidden])').length===1 && !storyText.hidden");
    await tap('Escape');
    await check('story cleared after close','viewer.hidden&&!storyText.textContent');
    await run('travel("回忆馆").then(function () { return true; })');
    await wait(300);

    await view(390, 844); // 手机宽度
    await openDesk();
    await check('phone: library fits width', 'roll.lib().getBoundingClientRect().width <= innerWidth + 1');
    await check('phone: no horizontal overflow', 'desk.scrollWidth <= desk.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1');
    await check('phone: cards render', 'roll.keys().length > 0');
    await shot('album-phone');
    await closeDesk();
    await check('back in memory room', 'scene', '回忆馆');
  } finally {
    await closeDesk();
    await view(1280, 800);
    await run('(window.roll && (albums = window.roll.orig), delete window.roll, true)');
  }
}
