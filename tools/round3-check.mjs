import {writeFile} from 'node:fs/promises';
const gift="# 暮光花钟 · 一圈十二个时刻\n颜色 #f5ba66\n重复 12\n  抬笔\n  前进 122\n  落笔\n  重复 5\n    前进 24\n    右转 144\n  结束\n  抬笔\n  右转 180\n  前进 122\n  右转 210\n结束\n落笔\n颜色 #5fc7b3\n重复 24\n  重复 2\n    前进 56\n    右转 26\n    前进 56\n    右转 154\n  结束\n  右转 15\n结束\n颜色 #ff9880\n重复 12\n  重复 4\n    前进 32\n    右转 90\n  结束\n  右转 30\n结束\n";
// Independent checks for the Claude-led additions in the offline house.
// Imported only from house-check.mjs, after starting a disposable browser.
export async function extended({run,check,wait,view,shot,key,tap,send,output}) {
  await run(`enterWorld({name:'蓝窗小屋',id:'desk-a',created:1,played:1,games:{},projects:{'2026-01-01':'保留笔记'}})`);
  await run(`travel('编程室')`);
  await wait(180);
  await check('programming room reached',"scene==='编程室' && !menuOpen && !desk.open");
  await shot('desk');
  const point=await run("(()=>{const p=new DOMMatrix(projection).transformPoint({x:.78,y:1.58,z:-3.198,w:1});return {x:(1+p.x/p.w)*canvas.clientWidth/2,y:(1-p.y/p.w)*canvas.clientHeight/2}})()");
  for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{...point,type,button:'left',clickCount:1});
  await wait(180);
  await check('click right monitor',"desk.open&&!!desk.querySelector('.plotter')");
  await run('desk.close()');await wait(180);
  await run("kid.x=0;kid.z=-.42;kid.face=Math.PI;toggleView()");
  await shot('monitors');
  await run('toggleView();kid.z=2');
  await tap('KeyE');
  await check('programming desk keyboard entry','desk.open');
  await check('previous project intact',"world.projects['2026-01-01']",'保留笔记');
  await run(`
    window.pressLabel=(name,parent=desk)=>{
      const b=[...parent.querySelectorAll('button')].find(x=>x.textContent.trim()===name);
      if(!b)throw Error('Missing button '+name);
      b.click();
    };
    window.fits=()=>desk.scrollWidth<=desk.clientWidth+1;
    window.savedProjects=JSON.stringify(world.projects);
  `);
  await check('desk contains project editor',"!!desk.querySelector('textarea')");
  await check('project with unsaved edits cannot leave silently',`
    window.confirm=()=>false;
    desk.querySelector('textarea').value='未保存的代码笔记';
    pressLabel('画笔实验室');
    desk.querySelector('textarea')?.value==='未保存的代码笔记'
  `);
  await run("window.confirm=()=>true;pressLabel('画笔实验室')");
  await check('activity opened',"!!desk.querySelector('.plotter canvas')");
  await check('program one operation count',"plotter.compile(desk.querySelector('textarea').value).length",121);
  await check('highlight one source line', "pressLabel('单步');desk.querySelector('.plotter-mark').classList.contains('is-on')");
  await check('run and pause', "pressLabel('运行');pressLabel('暂停');desk.querySelector('.plotter-status').textContent.includes('已暂停')");
  await run("pressLabel('运行')");
  for(let i=0;i<100;i++){if(await run("desk.querySelector('.plotter-status').textContent.includes('完成')"))break;await wait(150);}
  await check('first program completes', "desk.querySelector('.plotter-status').textContent.includes('完成')");
  await shot('plotter');
  await run(`window.doEdit=t=>{const el=desk.querySelector('textarea');el.value=t;el.dispatchEvent(new Event('input'))};
    window.anchorClick=HTMLAnchorElement.prototype.click;window.pngBytes=null;
    HTMLAnchorElement.prototype.click=async function(){window.pngBytes=await (await fetch(this.href)).blob()};
    pressLabel('导出 PNG')`);
  await wait(400);
  await check('1080 pixel export', "createImageBitmap(pngBytes).then(i=>[i.width,i.height,pngBytes.type])",[1080,1080,'image/png']);
  async function capture(name) {
    for(let i=0;i<60&&!await run("!!pngBytes");i++)await wait(80);
    const png=await run("new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result.split(',')[1]);f.readAsDataURL(pngBytes)})");
    await writeFile(output+'/'+name+'.png',Buffer.from(png,'base64'));
    await writeFile(output+'/'+name+'.txt',await run("desk.querySelector('textarea').value"));
  }
  await capture('01-玉莲方阵');
  await run(`
    window.upload=(s,name='图案.txt')=>{
      const d=new DataTransfer(),el=desk.querySelector('input[type=file]');
      d.items.add(new File([s],name));el.files=d.files;el.dispatchEvent(new Event('change'));
    };
    window.draft=()=>desk.querySelector('textarea').value;
    window.initial=draft();window.plotterNotice=()=>desk.querySelector('.plotter-files p').textContent;
    window.confirm=()=>false;
  `);
  async function upload(expression) {
    await run(expression);
    for(let i=0;i<60&&await run("plotterNotice().includes('正在读取')");i++)await wait(40);
  }
  for(const [expr,reason] of [["'前进 12','bad.js'",'.txt'],["'a'.repeat(16004)",'过大'],["new Uint8Array([255])",'UTF-8'],["'非法指令'",'无法打开'],["'前进 12'",'取消'],["'# 空文件'",'没有'],["'前进 1'+String.fromCharCode(0)",'控制字符']]){
    await upload("upload("+expr+")");
    await check('file protection '+reason,"draft()===initial&&plotterNotice().includes("+JSON.stringify(reason)+")");
  }
  await upload("confirm=()=>true;upload('前进 22');doEdit('前进 33')");
  await check('concurrent draft edit survives',"draft()==='前进 33'&&plotterNotice().includes('变化')");
  await run("pngBytes=null;pressLabel('保存指令')");
  await wait(150);
  await check('save as text','pngBytes.text()','前进 33');
  await run("pressLabel('恢复示例')");
  for(const [name,count] of [['02-琥珀星环',201],['03-星轨织锦',321],['04-暮光花钟',null]]){
    if(count)await run("pressLabel("+JSON.stringify(name.slice(3))+")");
    else {
      await upload("upload("+JSON.stringify(gift)+")");
      await check('load without executing',"draft()=== "+JSON.stringify(gift)+" && desk.querySelector('.plotter-status').textContent.includes('已编译')");
    }
    await run("window.nSteps=plotter.compile(draft()).length");
    if(count)await check('operation count '+name,'nSteps',count);
    await run("for(let i=0;i<nSteps;i++)pressLabel('单步');pngBytes=null;pressLabel('导出 PNG')");
    await capture(name);
    await check('export '+name,'createImageBitmap(pngBytes).then(i=>i.width===1080&&i.height===1080)');
  }
  await run("pressLabel('恢复示例');pressLabel('玉莲方阵')");
  await run("HTMLAnchorElement.prototype.click=anchorClick");
  await check('invalid instruction line 2', "doEdit('前进 12\\n故意写错');desk.querySelector('.is-error.plotter-status').textContent.includes('第 2 行')");
  await check('draft survives tab change',"pressLabel('琥珀星环');pressLabel('玉莲方阵');desk.querySelector('textarea').value.includes('故意写错')");
  await check('declining reset keeps draft',"window.confirm=()=>false;pressLabel('恢复示例');desk.querySelector('textarea').value.includes('故意写错')");
  await run("window.confirm=()=>true;pressLabel('恢复示例');pressLabel('琥珀星环');pressLabel('运行')");
  await wait(500);
  await check('original project storage unchanged',"JSON.stringify(world.projects)===savedProjects");
  await view(390,844);
  await check('mobile plotter fits','fits()');
  await shot('small-plotter');
  await view();
  await run('desk.close()');
  await wait(150);
  await check('lab state isolated between worlds',`
    window.beforeWorld=world; world={...world,id:'desk-b'};plotter.open();
    desk.querySelector('[aria-selected=true]').textContent`,'玉莲方阵');
  await run('desk.close();world=beforeWorld');await wait(150);
  await check('lab resumes selected sample', "plotter.open();desk.querySelector('[aria-selected=true]').textContent",'琥珀星环');
  await check('back to notebook', "pressLabel('返回工作站');!!desk.querySelector('.openPlotter')");
  await run('desk.close()');await wait(150);
  const {albumReview}=await import('./album-review.mjs');
  await albumReview({run,check,wait,view,shot,tap,send});
  for(const name of ['游戏室','照片厅','音乐室','日记室','编程室','回忆馆','花园']){
    await run('travel('+JSON.stringify(name)+')');await wait(150);
    await check('visit '+name,'currentArea().name',name);
    await shot('room-'+name);
  }
}
