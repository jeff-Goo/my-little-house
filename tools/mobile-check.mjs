const H = "const D=document.querySelector('#desk'),P=D.querySelector('.plotter'),q=s=>P.querySelector(s),r=e=>e.getBoundingClientRect(),cs=e=>getComputedStyle(e),B=[...P.querySelectorAll('button')].filter(b=>b.getClientRects().length);";
const js = body => `(()=>{${H}return ${body}})()`;
const toBottom = js('(D.scrollTop=D.scrollHeight,true)');

export const summary = '本补丁针对中文绘图器的窄屏可用性：在六百四十像素以下把全部按钮提升到至少四十四像素高，编辑区字号改为十六像素并保持二十像素行高，把草稿提醒与文件操作合成醒目卡片，突出保存指令，保留DOM顺序与桌面样式，并附移动端检查脚本。';

export async function mobileCheck({ run, check, view, shot, wait }) {
  const settle = () => wait(300);
  await view(390, 844); await settle();
  await run(toBottom); await settle();
  await shot('editor');
  const draft = await run(js("q('textarea').value"));

  for (const [w, h] of [[320, 568], [390, 844]]) {
    await view(w, h); await settle();
    await run(toBottom); await settle();
    const t = `${w}px `;
    await check(t + '无横向溢出', js("D.scrollWidth<=D.clientWidth&&document.documentElement.scrollWidth<=innerWidth&&[...P.querySelectorAll('*:not(input[type=file])')].every(e=>{const a=r(e),d=r(D);return !a.width||(a.left>=d.left-1&&a.right<=d.right+1)})"));
    await check(t + '按钮≥44px且单行完整', js('B.length>=9&&B.every(b=>{const a=r(b);return a.height>=44&&a.height<64&&b.scrollWidth<=b.clientWidth+1})'));
    await check(t + '编辑区字体', js("[cs(q('textarea')).fontSize,cs(q('textarea')).lineHeight]"), ['16px', '20px']);
    await check(t + '草稿提醒可见且与文件操作成组', js("(s=>{const a=r(s),f=r(q('.plotter-files')),d=r(D);return s.textContent.includes('刷新会清空草稿')&&cs(s).visibility==='visible'&&+cs(s).opacity===1&&a.height>=20&&a.top>=d.top&&a.bottom<=Math.min(d.bottom,innerHeight)&&Math.abs(f.top-a.bottom)<=2&&cs(s).backgroundColor===cs(q('.plotter-files')).backgroundColor})(q('.plotter-code > small'))"));
    await check(t + '保存指令醒目', js("(([s,o])=>s.textContent.includes('保存指令')&&cs(s).backgroundColor!==cs(o).backgroundColor)([...q('.plotter-files').querySelectorAll('button')])"));
    await check(t + '画布在代码上方且DOM顺序不变', js("r(q('.plotter-stage')).bottom<=r(q('.plotter-code')).top&&!!(q('.plotter-code').compareDocumentPosition(q('.plotter-stage'))&4)"));
  }

  await view(1280, 850); await settle();
  await check('桌面样式不变', js("[cs(q('textarea')).fontSize,cs(B[0]).minHeight,cs(P).gridTemplateColumns.split(' ').length,cs(q('.plotter-code > small')).backgroundColor,Math.abs(r(q('.plotter-stage')).top-r(q('.plotter-code')).top)<1]"), ['13px', '34px', 2, 'rgba(0, 0, 0, 0)', true]);
  await check('草稿未被改动', js("q('textarea').value"), draft);
}
